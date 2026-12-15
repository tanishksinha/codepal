"use client";

import * as React from "react";
import { useCommandCenter } from "@/components/providers/command-provider";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

interface ShortcutRow {
  keys: readonly string[];
  separator?: "+" | "then" | "/";
  label: string;
}

const SHORTCUT_GROUPS: ReadonlyArray<{ title: string; rows: readonly ShortcutRow[] }> = [
  {
    title: "Global",
    rows: [
      { keys: ["Ctrl", "K"], separator: "+", label: "Open command palette (⌘K on macOS)" },
      { keys: ["?"], label: "Open keyboard shortcuts" },
      { keys: ["/"], label: "Focus page search" },
      { keys: ["Esc"], label: "Close dialog or popover" },
    ],
  },
  {
    title: "Navigate (press g then key)",
    rows: [
      { keys: ["g", "t"], separator: "then", label: "Go to Today" },
      { keys: ["g", "c"], separator: "then", label: "Go to Contests" },
      { keys: ["g", "u"], separator: "then", label: "Go to Upsolve" },
      { keys: ["g", "h"], separator: "then", label: "Go to Hackathons" },
      { keys: ["g", "a"], separator: "then", label: "Go to Activity" },
      { keys: ["g", "s"], separator: "then", label: "Go to Settings" },
    ],
  },
  {
    title: "Lists (/upsolve & /contests)",
    rows: [
      { keys: ["j", "k"], separator: "/", label: "Move down / up" },
      { keys: ["o", "Enter"], separator: "/", label: "Open focused item" },
      { keys: ["s"], label: "Snooze focused upsolve item" },
      { keys: ["d"], label: "Dismiss focused upsolve item" },
      { keys: ["n"], label: "Add or edit note on focused upsolve item" },
    ],
  },
];

export function ShortcutHelpSheet() {
  const { shortcutsOpen, setShortcutsOpen } = useCommandCenter();

  return (
    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent data-testid="shortcut-help-dialog" className="w-[min(92vw,540px)] p-5">
        <div className="space-y-4">
          <div className="space-y-1 pr-8">
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>
              Every screen works from the keyboard. Single-key shortcuts pause while typing in an
              input.
            </DialogDescription>
          </div>

          <div className="space-y-4">
            {SHORTCUT_GROUPS.map((group) => (
              <section key={group.title} className="space-y-2">
                <h3 className="font-mono text-xs font-medium tracking-wide text-muted uppercase">
                  {group.title}
                </h3>
                <ul className="divide-y divide-border rounded-md border border-border bg-surface-2">
                  {group.rows.map((row) => (
                    <li
                      key={row.label}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <span className="text-text">{row.label}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        {row.keys.map((k, idx) => (
                          <React.Fragment key={`${row.label}-${k}`}>
                            {idx > 0 && row.separator ? (
                              <span className="text-muted">{row.separator}</span>
                            ) : null}
                            <kbd className="rounded-sm border border-border bg-bg px-1.5 py-0.5 font-mono text-xs text-accent">
                              {k}
                            </kbd>
                          </React.Fragment>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
