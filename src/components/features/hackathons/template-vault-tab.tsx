"use client";

import * as React from "react";
import { Check, Copy, ExternalLink, GitBranch, Plus, Trash2 } from "lucide-react";
import { createTemplate, deleteTemplate } from "@/app/actions/hackathons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import type { TemplateView } from "@/lib/db/hackathons";
import {
  buildGhTemplateCommand,
  buildGitHubGenerateUrl,
  parseGitHubTemplateUrl,
} from "@/lib/hackathons/templates";

export interface TemplateVaultTabProps {
  templates: TemplateView[];
  onTemplateCreated: (tpl: TemplateView) => void;
  onTemplateDeleted: (templateId: string) => void;
}

export function TemplateVaultTab({
  templates,
  onTemplateCreated,
  onTemplateDeleted,
}: TemplateVaultTabProps) {
  const { pushToast } = useToast();
  const [name, setName] = React.useState("");
  const [repoUrl, setRepoUrl] = React.useState("");
  const [stackInput, setStackInput] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  async function handleAddTemplate(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;

    const parsedUrl = parseGitHubTemplateUrl(repoUrl);
    if (!parsedUrl) {
      setFormError("Only https://github.com/<owner>/<repo> URLs are accepted.");
      return;
    }

    const stack = stackInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 15);

    setFormError(null);
    setSaving(true);
    const res = await createTemplate({
      name: name.trim(),
      repoUrl: parsedUrl.canonicalUrl,
      stack,
      notes: notes.trim(),
    });
    setSaving(false);

    if (!res.ok) {
      setFormError(res.error);
      return;
    }

    onTemplateCreated(res.template);
    setName("");
    setRepoUrl("");
    setStackInput("");
    setNotes("");
    pushToast({ title: `Saved template "${res.template.name}"` });
  }

  async function handleDelete(tpl: TemplateView) {
    const res = await deleteTemplate({ id: tpl.id });
    if (!res.ok) {
      pushToast({ title: "Could not delete template", description: res.error, variant: "danger" });
      return;
    }
    onTemplateDeleted(tpl.id);
    pushToast({ title: `Deleted template "${tpl.name}"` });
  }

  async function handleCopyCmd(tplId: string, cmd: string) {
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      // Ignore headless clipboard rejection
    }
    setCopiedId(tplId);
    pushToast({ title: "Copied gh command", description: cmd });
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === tplId ? null : curr));
    }, 2000);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]" data-testid="template-vault-tab">
      <Panel title="Add GitHub template">
        <form
          onSubmit={(e) => {
            void handleAddTemplate(e);
          }}
          className="space-y-3"
        >
          <div className="space-y-1">
            <label htmlFor="tpl-name" className="block font-mono text-xs text-muted">
              Template name *
            </label>
            <Input
              id="tpl-name"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
              placeholder="Next.js + Supabase Starter"
              data-testid="vault-name-input"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="tpl-url" className="block font-mono text-xs text-muted">
              GitHub repository URL *
            </label>
            <Input
              id="tpl-url"
              type="url"
              required
              value={repoUrl}
              onChange={(e) => {
                setRepoUrl(e.target.value);
              }}
              placeholder="https://github.com/owner/repo"
              data-testid="vault-url-input"
              className="font-mono text-xs"
            />
            <p className="text-[11px] text-muted">
              Accepts only https://github.com/owner/repo URLs.
            </p>
          </div>

          <div className="space-y-1">
            <label htmlFor="tpl-stack" className="block font-mono text-xs text-muted">
              Stack tags (comma-separated)
            </label>
            <Input
              id="tpl-stack"
              value={stackInput}
              onChange={(e) => {
                setStackInput(e.target.value);
              }}
              placeholder="nextjs, tailwind, supabase"
              data-testid="vault-stack-input"
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="tpl-notes" className="block font-mono text-xs text-muted">
              Notes
            </label>
            <textarea
              id="tpl-notes"
              rows={2}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
              }}
              placeholder="Pre-configured auth, CI, Tailwind tokens..."
              className="w-full rounded-md border border-border bg-bg p-2 text-xs text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            />
          </div>

          {formError ? (
            <p role="alert" data-testid="vault-form-error" className="text-xs text-danger">
              {formError}
            </p>
          ) : null}

          <Button type="submit" size="sm" disabled={saving} data-testid="vault-submit-btn">
            <Plus aria-hidden="true" className="size-3.5" />
            <span>{saving ? "Saving…" : "Save to vault"}</span>
          </Button>
        </form>
      </Panel>

      <Panel
        title={`Template Vault (${String(templates.length)})`}
        state={templates.length === 0 ? "empty" : "ready"}
        empty={{
          message:
            "No starter templates saved yet. Add your go-to GitHub template repos on the left.",
        }}
      >
        <ul className="space-y-3" data-testid="vault-list">
          {templates.map((tpl) => {
            const parsed = parseGitHubTemplateUrl(tpl.repoUrl);
            const generateUrl = parsed
              ? buildGitHubGenerateUrl(parsed.owner, parsed.repo)
              : tpl.repoUrl;
            const ghCmd = parsed
              ? buildGhTemplateCommand(tpl.name, parsed.owner, parsed.repo)
              : null;

            return (
              <li
                key={tpl.id}
                data-testid={`vault-item-${tpl.id}`}
                className="space-y-2.5 rounded-md border border-border bg-bg p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <GitBranch aria-hidden="true" className="size-4 text-accent" />
                      <h3 className="text-sm font-semibold text-text">{tpl.name}</h3>
                    </div>
                    <p className="font-mono text-xs text-muted">{tpl.repoUrl}</p>
                  </div>

                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete template ${tpl.name}`}
                    onClick={() => {
                      void handleDelete(tpl);
                    }}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5 text-muted" />
                  </Button>
                </div>

                {tpl.stack.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {tpl.stack.map((tag) => (
                      <Badge key={tag} tone="neutral">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                {tpl.notes ? <p className="text-xs text-muted">{tpl.notes}</p> : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button asChild size="sm" variant="secondary">
                    <a
                      href={generateUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`vault-use-${tpl.id}`}
                    >
                      <span>Use template</span>
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </a>
                  </Button>

                  {ghCmd ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid={`vault-copy-${tpl.id}`}
                      onClick={() => {
                        void handleCopyCmd(tpl.id, ghCmd);
                      }}
                    >
                      {copiedId === tpl.id ? (
                        <Check aria-hidden="true" className="size-3.5 text-success" />
                      ) : (
                        <Copy aria-hidden="true" className="size-3.5" />
                      )}
                      <span>{copiedId === tpl.id ? "Copied" : "Copy gh command"}</span>
                    </Button>
                  ) : null}
                </div>

                {ghCmd ? (
                  <code className="rounded block overflow-x-auto border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-muted">
                    {ghCmd}
                  </code>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
