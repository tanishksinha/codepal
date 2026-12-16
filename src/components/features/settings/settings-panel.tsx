"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Columns3,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { deleteMyAccount } from "@/app/actions/account";
import { updateProfileActivitySettings } from "@/app/actions/activity";
import { rotatePersonalIcsToken, setShowTrioTags } from "@/app/actions/trio";
import {
  NotificationsPanel,
  type AccountEmailState,
} from "@/components/features/settings/notifications-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import type { NotificationPrefsView, PublicNotificationChannel } from "@/lib/db/reminders";
import type { DailyTrioBundle } from "@/lib/db/trio";
import type { ChannelAvailability } from "@/lib/notify/types";
import { PALETTE_QUERY_KEY, TRIO_QUERY_KEY } from "@/lib/query-keys";

export interface SettingsPanelProps {
  initialShowTrioTags: boolean;
  initialFeedUrl: string;
  initialChannels: PublicNotificationChannel[];
  initialPrefs: NotificationPrefsView;
  availability: ChannelAvailability;
  accountEmailState: AccountEmailState;
  timezone: string;
  initialGithubUsername?: string | null;
  initialCockpitDensity?: boolean;
}

export function SettingsPanel({
  initialShowTrioTags,
  initialFeedUrl,
  initialChannels,
  initialPrefs,
  availability,
  accountEmailState,
  timezone,
  initialGithubUsername = null,
  initialCockpitDensity = false,
}: SettingsPanelProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [showTags, setShowTags] = React.useState(initialShowTrioTags);
  const [savingTags, setSavingTags] = React.useState(false);
  const [githubUsername, setGithubUsername] = React.useState(initialGithubUsername ?? "");
  const [selectedTimezone, setSelectedTimezone] = React.useState(timezone);
  const [cockpitDensity, setCockpitDensity] = React.useState(initialCockpitDensity);
  const [savingProfile, setSavingProfile] = React.useState(false);
  const [savingDensity, setSavingDensity] = React.useState(false);
  const [feedUrl, setFeedUrl] = React.useState(initialFeedUrl);
  const [copiedFeed, setCopiedFeed] = React.useState(false);
  const [confirmingRotate, setConfirmingRotate] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = React.useState("");
  const [deletingAccount, setDeletingAccount] = React.useState(false);

  async function handleSaveProfileSettings(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    const trimmedGh = githubUsername.trim();
    const res = await updateProfileActivitySettings({
      githubUsername: trimmedGh ? trimmedGh : null,
      timezone: selectedTimezone.trim(),
    });
    setSavingProfile(false);
    if (!res.ok) {
      pushToast({
        title: "Could not save profile settings",
        description: res.error,
        variant: "danger",
      });
      return;
    }
    pushToast({ title: "Profile & activity settings saved" });
    router.refresh();
  }

  async function handleToggleCockpitDensity() {
    if (savingDensity) return;
    const next = !cockpitDensity;
    const prev = cockpitDensity;
    setCockpitDensity(next);
    setSavingDensity(true);
    const res = await updateProfileActivitySettings({ cockpitDensity: next });
    setSavingDensity(false);
    if (!res.ok) {
      setCockpitDensity(prev);
      pushToast({
        title: "Could not save display preference",
        description: res.error,
        variant: "danger",
      });
      return;
    }
    pushToast({
      title: next ? "Cockpit density enabled (3 columns at >= 1536 px)" : "Standard layout enabled",
    });
    router.refresh();
  }

  async function handleToggleTags() {
    if (savingTags) return;
    const next = !showTags;
    const prev = showTags;
    setShowTags(next);
    setSavingTags(true);

    const res = await setShowTrioTags({ showTrioTags: next });
    setSavingTags(false);

    if (!res.ok) {
      setShowTags(prev);
      pushToast({
        title: "Could not save preference",
        description: res.error,
        variant: "danger",
      });
      return;
    }

    queryClient.setQueryData<DailyTrioBundle | undefined>(TRIO_QUERY_KEY, (old) =>
      old ? { ...old, showTrioTags: next } : old,
    );
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
    pushToast({ title: next ? "Daily Trio tags visible" : "Daily Trio tags hidden" });
  }

  async function handleCopyFeed() {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopiedFeed(true);
      window.setTimeout(() => {
        setCopiedFeed(false);
      }, 2500);
    } catch {
      // Clipboard may be blocked in headless contexts; input stays selectable.
    }
  }

  async function handleRotateToken() {
    if (rotating) return;
    setRotating(true);
    const res = await rotatePersonalIcsToken();
    setRotating(false);
    setConfirmingRotate(false);

    if (!res.ok) {
      pushToast({
        title: "Could not rotate calendar token",
        description: res.error,
        variant: "danger",
      });
      return;
    }

    const base = feedUrl.replace(/\/api\/ics\/[^/]+$/, "");
    setFeedUrl(`${base}/api/ics/${res.token}.ics`);
    pushToast({
      title: "Calendar feed token rotated",
      description: "Re-subscribe in your calendar app with the new URL.",
    });
  }

  async function handleDeleteAccount(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (deletingAccount) return;
    setDeletingAccount(true);
    const res = await deleteMyAccount({ confirmation: deleteConfirmText.trim() });
    if (!res.ok) {
      setDeletingAccount(false);
      pushToast({
        title: "Could not delete account",
        description: res.error,
        variant: "danger",
      });
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <div data-page="settings" className="grid max-w-4xl gap-4">
      <Panel title="Profile, GitHub & display">
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              void handleSaveProfileSettings(e);
            }}
            data-testid="settings-profile-form"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="settings-github-username"
                className="block text-xs font-medium text-text"
              >
                GitHub username
              </label>
              <Input
                id="settings-github-username"
                type="text"
                value={githubUsername}
                onChange={(e) => {
                  setGithubUsername(e.target.value);
                }}
                placeholder="octocat"
                data-testid="settings-github-username"
                className="font-mono text-xs"
              />
              <p className="text-xs text-muted">
                Private contributions show only if you turn them on in your GitHub profile.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-timezone" className="block text-xs font-medium text-text">
                Timezone (IANA)
              </label>
              <Input
                id="settings-timezone"
                type="text"
                value={selectedTimezone}
                onChange={(e) => {
                  setSelectedTimezone(e.target.value);
                }}
                placeholder="Asia/Kolkata"
                data-testid="settings-timezone"
                className="font-mono text-xs"
                required
              />
              <p className="text-xs text-muted">
                Used for streak day boundaries, quiet hours, and local contest times.
              </p>
            </div>

            <div className="flex justify-end sm:col-span-2">
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={savingProfile}
                data-testid="settings-save-profile"
              >
                {savingProfile ? "Saving…" : "Save profile"}
              </Button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-text">Cockpit density</p>
              <p className="text-xs text-muted">
                At 1536 px and wider, show three columns on /today: Radar | Queue and heatmap | Up
                next.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={savingDensity}
              aria-pressed={cockpitDensity}
              data-testid="settings-toggle-cockpit-density"
              onClick={() => {
                void handleToggleCockpitDensity();
              }}
            >
              <Columns3 aria-hidden="true" className="size-3.5" />
              <span>{cockpitDensity ? "3-column on" : "2-column default"}</span>
            </Button>
          </div>
        </div>
      </Panel>

      <NotificationsPanel
        initialChannels={initialChannels}
        initialPrefs={initialPrefs}
        availability={availability}
        accountEmailState={accountEmailState}
        timezone={timezone}
      />

      <Panel title="Calendar feed">
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Your personal <code className="font-mono text-text">.ics</code> feed includes upcoming
            contests you have not muted and open deadlines from your active hackathon cards.
            Rotating the token immediately revokes the previous URL.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="settings-ics-feed" className="sr-only">
              Personal calendar feed URL
            </label>
            <input
              id="settings-ics-feed"
              readOnly
              value={feedUrl}
              onFocus={(e) => {
                e.currentTarget.select();
              }}
              className="min-h-9 min-w-0 flex-1 rounded-md border border-border bg-bg px-2.5 py-1.5 font-mono text-xs text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="settings-copy-ics"
              onClick={() => {
                void handleCopyFeed();
              }}
            >
              {copiedFeed ? (
                <>
                  <Check aria-hidden="true" className="size-3.5 text-success" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy aria-hidden="true" className="size-3.5" />
                  <span>Copy URL</span>
                </>
              )}
            </Button>

            {confirmingRotate ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  disabled={rotating}
                  data-testid="settings-confirm-rotate-ics"
                  onClick={() => {
                    void handleRotateToken();
                  }}
                >
                  <KeyRound aria-hidden="true" className="size-3.5" />
                  <span>{rotating ? "Rotating…" : "Confirm rotate"}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={rotating}
                  onClick={() => {
                    setConfirmingRotate(false);
                  }}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="settings-rotate-ics"
                onClick={() => {
                  setConfirmingRotate(true);
                }}
              >
                <KeyRound aria-hidden="true" className="size-3.5" />
                <span>Rotate token</span>
              </Button>
            )}
          </div>
        </div>
      </Panel>

      <Panel title="Daily Trio">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-medium text-text">Show problem tags on Daily Trio cards</p>
            <p className="text-xs text-muted">
              Hidden by default so Codeforces tags and CSES categories do not spoil the approach.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={savingTags}
            aria-pressed={showTags}
            data-testid="settings-toggle-trio-tags"
            onClick={() => {
              void handleToggleTags();
            }}
          >
            {showTags ? (
              <>
                <EyeOff aria-hidden="true" className="size-3.5" />
                <span>Hide tags</span>
              </>
            ) : (
              <>
                <Eye aria-hidden="true" className="size-3.5" />
                <span>Show tags</span>
              </>
            )}
          </Button>
        </div>
      </Panel>

      <Panel title="Data & account">
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-medium text-text">Export my data</p>
              <p className="text-xs text-muted">
                Download your profile, submissions, upsolve queue, Daily Trio, hackathons,
                reminders, and activity log as JSON. Notification channel secrets are exported as
                masked hints only, and your personal calendar token is omitted.
              </p>
            </div>
            <Button asChild size="sm" variant="secondary" data-testid="settings-export-data">
              <a href="/api/export" download>
                <Download aria-hidden="true" className="size-3.5" />
                <span>Export JSON</span>
              </a>
            </Button>
          </div>

          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-medium text-danger">
                  <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                  <span>Delete account</span>
                </p>
                <p className="text-xs text-muted">
                  Permanently remove your Cockpit account and all associated data across every
                  table. This cannot be undone.
                </p>
              </div>
              {!confirmingDelete ? (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  data-testid="settings-delete-account-trigger"
                  onClick={() => {
                    setConfirmingDelete(true);
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                  <span>Delete account</span>
                </Button>
              ) : null}
            </div>

            {confirmingDelete ? (
              <form
                onSubmit={(e) => {
                  void handleDeleteAccount(e);
                }}
                data-testid="settings-delete-account-form"
                className="space-y-3 rounded-md border border-danger/40 bg-danger/5 p-3"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="settings-delete-confirm"
                    className="block text-xs font-medium text-text"
                  >
                    Type <code className="font-mono font-semibold text-danger">DELETE</code> to
                    confirm permanent account deletion
                  </label>
                  <Input
                    id="settings-delete-confirm"
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => {
                      setDeleteConfirmText(e.target.value);
                    }}
                    placeholder="DELETE"
                    autoComplete="off"
                    data-testid="settings-delete-confirm-input"
                    className="max-w-xs font-mono text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    variant="danger"
                    disabled={deletingAccount}
                    data-testid="settings-delete-confirm-submit"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                    <span>{deletingAccount ? "Deleting…" : "Permanently delete account"}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={deletingAccount}
                    onClick={() => {
                      setConfirmingDelete(false);
                      setDeleteConfirmText("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      </Panel>
    </div>
  );
}
