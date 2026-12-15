"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Eye, EyeOff, KeyRound } from "lucide-react";
import { rotatePersonalIcsToken, setShowTrioTags } from "@/app/actions/trio";
import {
  NotificationsPanel,
  type AccountEmailState,
} from "@/components/features/settings/notifications-panel";
import { Button } from "@/components/ui/button";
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
}

export function SettingsPanel({
  initialShowTrioTags,
  initialFeedUrl,
  initialChannels,
  initialPrefs,
  availability,
  accountEmailState,
  timezone,
}: SettingsPanelProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [showTags, setShowTags] = React.useState(initialShowTrioTags);
  const [savingTags, setSavingTags] = React.useState(false);
  const [feedUrl, setFeedUrl] = React.useState(initialFeedUrl);
  const [copiedFeed, setCopiedFeed] = React.useState(false);
  const [confirmingRotate, setConfirmingRotate] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);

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

  return (
    <div data-page="settings" className="grid max-w-4xl gap-4">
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
    </div>
  );
}
