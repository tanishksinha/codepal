"use client";

import * as React from "react";
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Mail,
  MessageSquare,
  PauseCircle,
  Send,
  Trash2,
} from "lucide-react";
import {
  addDiscordChannel,
  addEmailChannel,
  addWebPushChannel,
  deleteNotificationChannel,
  listMyNotificationChannels,
  sendTestNotification,
  startTelegramLink,
  toggleNotificationChannel,
  updateNotificationPrefs,
} from "@/app/actions/reminders";
import { REMINDER_CONFIG, type ChannelType } from "@/config/reminders";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import type { NotificationPrefsView, PublicNotificationChannel } from "@/lib/db/reminders";
import type { ChannelAvailability } from "@/lib/notify/types";
import { formatOffsetLabel } from "@/lib/reminders";
import { cn } from "@/lib/utils";

export type AccountEmailState =
  { status: "deliverable"; maskedEmail: string } | { status: "missing" | "private_noreply" };

export interface NotificationsPanelProps {
  initialChannels: PublicNotificationChannel[];
  initialPrefs: NotificationPrefsView;
  availability: ChannelAvailability;
  accountEmailState: AccountEmailState;
  timezone: string;
}

const CHANNEL_META: Record<
  ChannelType,
  { label: string; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }> }
> = {
  telegram: { label: "Telegram", icon: Send },
  discord: { label: "Discord", icon: MessageSquare },
  email: { label: "Email", icon: Mail },
  webpush: { label: "Browser push", icon: BellRing },
};

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function detectDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Browser push";
  const ua = navigator.userAgent;
  const browser = ua.includes("Edg/")
    ? "Edge"
    : ua.includes("Firefox/")
      ? "Firefox"
      : ua.includes("Chrome/")
        ? "Chrome"
        : ua.includes("Safari/")
          ? "Safari"
          : "Browser";
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS X/i.test(ua)
          ? "macOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : "device";
  return `${browser} on ${os}`;
}

export function NotificationsPanel({
  initialChannels,
  initialPrefs,
  availability,
  accountEmailState,
  timezone,
}: NotificationsPanelProps) {
  const { pushToast } = useToast();
  const [channels, setChannels] = React.useState<PublicNotificationChannel[]>(initialChannels);
  const [prefs, setPrefs] = React.useState<NotificationPrefsView>(initialPrefs);
  const [liveStatus, setLiveStatus] = React.useState<string>("");
  const [errorBanner, setErrorBanner] = React.useState<string | null>(null);

  // Per-action busy flags
  const [testingChannelId, setTestingChannelId] = React.useState<string | null>(null);
  const [togglingChannelId, setTogglingChannelId] = React.useState<string | null>(null);
  const [savingPrefs, setSavingPrefs] = React.useState(false);

  // Add-channel form states
  const [discordUrl, setDiscordUrl] = React.useState("");
  const [savingDiscord, setSavingDiscord] = React.useState(false);
  const [savingEmail, setSavingEmail] = React.useState(false);
  const [savingWebPush, setSavingWebPush] = React.useState(false);
  const [telegramLink, setTelegramLink] = React.useState<string | null>(null);
  const [telegramCopied, setTelegramCopied] = React.useState(false);
  const [startingTelegram, setStartingTelegram] = React.useState(false);

  // Pending delete timers so Undo cancels server deletion cleanly
  const pendingDeletesRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  React.useEffect(() => {
    const map = pendingDeletesRef.current;
    return () => {
      for (const [channelId, timer] of map.entries()) {
        clearTimeout(timer);
        void deleteNotificationChannel({ channelId });
      }
      map.clear();
    };
  }, []);

  // Poll for Telegram link completion while deep link is active
  React.useEffect(() => {
    if (!telegramLink) return;
    let cancelled = false;
    const prevTelegramIds = new Set(
      channels.filter((c) => c.type === "telegram" && c.verifiedAt).map((c) => c.id),
    );
    const prevTelegramVerified = channels.find((c) => c.type === "telegram")?.verifiedAt ?? null;

    const timer = window.setInterval(() => {
      void listMyNotificationChannels().then((res) => {
        if (cancelled || !res.ok) return;
        const linked = res.channels.find(
          (c) =>
            c.type === "telegram" &&
            c.verifiedAt !== null &&
            (!prevTelegramIds.has(c.id) || c.verifiedAt !== prevTelegramVerified),
        );
        if (linked) {
          setChannels(res.channels);
          setTelegramLink(null);
          setLiveStatus("Telegram channel linked.");
          pushToast({ title: "Telegram connected", description: linked.hint });
        }
      });
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [telegramLink, channels, pushToast]);

  async function handleStartTelegram() {
    if (startingTelegram) return;
    setErrorBanner(null);
    setStartingTelegram(true);
    const res = await startTelegramLink();
    setStartingTelegram(false);
    if (!res.ok) {
      setErrorBanner(res.error);
      pushToast({
        title: "Could not start Telegram link",
        description: res.error,
        variant: "danger",
      });
      return;
    }
    setTelegramLink(res.deepLinkUrl);
    setLiveStatus("Telegram link generated. Open the link in Telegram and press Start.");
  }

  async function handleCheckTelegramNow() {
    const res = await listMyNotificationChannels();
    if (!res.ok) return;
    setChannels(res.channels);
    const tg = res.channels.find((c) => c.type === "telegram" && c.verifiedAt);
    if (tg) {
      setTelegramLink(null);
      setLiveStatus("Telegram channel linked.");
      pushToast({ title: "Telegram connected", description: tg.hint });
    }
  }

  async function handleAddDiscord(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingDiscord || !discordUrl.trim()) return;
    setErrorBanner(null);
    setSavingDiscord(true);
    const res = await addDiscordChannel({ webhookUrl: discordUrl.trim() });
    setSavingDiscord(false);

    if (!res.ok) {
      setErrorBanner(res.error);
      pushToast({ title: "Discord webhook failed", description: res.error, variant: "danger" });
      return;
    }

    setChannels((prev) => [...prev, res.channel]);
    setDiscordUrl("");
    setLiveStatus("Discord webhook verified and saved.");
    pushToast({ title: "Discord channel added", description: "Test message sent." });
  }

  async function handleAddEmail() {
    if (savingEmail) return;
    setErrorBanner(null);
    setSavingEmail(true);
    const res = await addEmailChannel();
    setSavingEmail(false);

    if (!res.ok) {
      setErrorBanner(res.error);
      pushToast({ title: "Could not enable email", description: res.error, variant: "danger" });
      return;
    }

    setChannels((prev) => {
      const exists = prev.some((c) => c.id === res.channel.id);
      return exists
        ? prev.map((c) => (c.id === res.channel.id ? res.channel : c))
        : [...prev, res.channel];
    });
    setLiveStatus("Email channel verified and saved.");
    pushToast({ title: "Email reminders enabled", description: "Test email sent." });
  }

  async function handleAddWebPush() {
    if (savingWebPush) return;
    setErrorBanner(null);

    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !("Notification" in window)
    ) {
      const msg = "This browser does not support Web Push notifications.";
      setErrorBanner(msg);
      pushToast({ title: "Push unsupported", description: msg, variant: "danger" });
      return;
    }

    if (!availability.vapidPublicKey) {
      const msg = "Web Push VAPID key is not configured on this server.";
      setErrorBanner(msg);
      return;
    }

    setSavingWebPush(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setSavingWebPush(false);
        const msg = "Notification permission was not granted.";
        setErrorBanner(msg);
        pushToast({ title: "Permission denied", description: msg, variant: "danger" });
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToUint8Array(availability.vapidPublicKey),
        });
      }

      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error("Browser returned an incomplete push subscription.");
      }

      const res = await addWebPushChannel({
        subscription: {
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
        },
        deviceLabel: detectDeviceLabel(),
      });

      if (!res.ok) {
        setErrorBanner(res.error);
        pushToast({ title: "Could not enable push", description: res.error, variant: "danger" });
        return;
      }

      setChannels((prev) => [...prev, res.channel]);
      setLiveStatus("Browser push enabled on this device.");
      pushToast({ title: "Browser push enabled", description: "Test notification sent." });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not subscribe to browser push.";
      setErrorBanner(msg);
      pushToast({ title: "Push setup failed", description: msg, variant: "danger" });
    } finally {
      setSavingWebPush(false);
    }
  }

  async function handleSendTest(channel: PublicNotificationChannel) {
    if (testingChannelId) return;
    setErrorBanner(null);
    setTestingChannelId(channel.id);
    const res = await sendTestNotification({ channelId: channel.id });
    setTestingChannelId(null);

    if (!res.ok) {
      setErrorBanner(res.error);
      setLiveStatus(`Test failed for ${CHANNEL_META[channel.type].label}: ${res.error}`);
      pushToast({ title: "Test send failed", description: res.error, variant: "danger" });
      return;
    }

    setLiveStatus(`Test message sent to ${CHANNEL_META[channel.type].label}.`);
    pushToast({
      title: `Test sent to ${CHANNEL_META[channel.type].label}`,
      description: channel.hint,
    });
  }

  async function handleToggleChannel(channel: PublicNotificationChannel) {
    if (togglingChannelId) return;
    const nextEnabled = !channel.enabled;
    const snapshot = channels;

    // Optimistic update
    setChannels((prev) =>
      prev.map((c) =>
        c.id === channel.id
          ? {
              ...c,
              enabled: nextEnabled,
              failureCount: nextEnabled ? 0 : c.failureCount,
              disabledReason: nextEnabled ? null : c.disabledReason,
            }
          : c,
      ),
    );
    setTogglingChannelId(channel.id);

    const res = await toggleNotificationChannel({ channelId: channel.id, enabled: nextEnabled });
    setTogglingChannelId(null);

    if (!res.ok) {
      setChannels(snapshot);
      setErrorBanner(res.error);
      pushToast({ title: "Could not update channel", description: res.error, variant: "danger" });
      return;
    }

    setLiveStatus(`${CHANNEL_META[channel.type].label} ${nextEnabled ? "enabled" : "paused"}.`);
  }

  function handleRemoveChannel(channel: PublicNotificationChannel) {
    const snapshot = channels;
    setChannels((prev) => prev.filter((c) => c.id !== channel.id));

    const timer = setTimeout(() => {
      pendingDeletesRef.current.delete(channel.id);
      void deleteNotificationChannel({ channelId: channel.id }).then((res) => {
        if (!res.ok) {
          setChannels(snapshot);
          pushToast({
            title: "Could not remove channel",
            description: res.error,
            variant: "danger",
          });
        }
      });
    }, 5000);

    pendingDeletesRef.current.set(channel.id, timer);
    setLiveStatus(`Removed ${CHANNEL_META[channel.type].label}. Undo available for 5 seconds.`);
    pushToast({
      title: `Removed ${CHANNEL_META[channel.type].label}`,
      description: channel.hint,
      actionLabel: "Undo",
      durationMs: 5000,
      onAction: () => {
        const activeTimer = pendingDeletesRef.current.get(channel.id);
        if (activeTimer) {
          clearTimeout(activeTimer);
          pendingDeletesRef.current.delete(channel.id);
          setChannels(snapshot);
          setLiveStatus(`Restored ${CHANNEL_META[channel.type].label}.`);
        }
      },
    });
  }

  function handleToggleOffset(minutes: number) {
    setPrefs((prev) => {
      const exists = prev.contestMinutesBefore.includes(minutes);
      const next = exists
        ? prev.contestMinutesBefore.filter((m) => m !== minutes)
        : [...prev.contestMinutesBefore, minutes].sort((a, b) => b - a);
      return { ...prev, contestMinutesBefore: next };
    });
  }

  function handleToggleDeadlineOffset(hours: number) {
    setPrefs((prev) => {
      const exists = prev.deadlineHoursBefore.includes(hours);
      const next = exists
        ? prev.deadlineHoursBefore.filter((h) => h !== hours)
        : [...prev.deadlineHoursBefore, hours].sort((a, b) => b - a);
      return { ...prev, deadlineHoursBefore: next };
    });
  }

  async function handleSavePrefs(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingPrefs) return;
    setErrorBanner(null);

    if ((prefs.quietStart === null) !== (prefs.quietEnd === null)) {
      const msg = "Set both quiet-hours start and end, or clear both.";
      setErrorBanner(msg);
      return;
    }

    setSavingPrefs(true);
    const res = await updateNotificationPrefs(prefs);
    setSavingPrefs(false);

    if (!res.ok) {
      setErrorBanner(res.error);
      pushToast({ title: "Could not save preferences", description: res.error, variant: "danger" });
      return;
    }

    setLiveStatus("Notification preferences saved.");
    pushToast({ title: "Notification preferences saved" });
  }

  const hasEmailChannel = channels.some((c) => c.type === "email");

  return (
    <div id="notifications">
      <Panel
        title="Notifications"
        action={
          <span className="font-mono text-xs text-muted">
            {channels.filter((c) => c.enabled && c.verifiedAt).length} active
          </span>
        }
      >
        <div className="space-y-6">
          <div role="status" aria-live="polite" className="sr-only">
            {liveStatus}
          </div>

          {errorBanner ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-danger/50 bg-danger/10 p-3 text-xs text-danger"
            >
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{errorBanner}</span>
            </div>
          ) : null}

          {!availability.encryptionConfigured ? (
            <div className="rounded-md border border-warning/50 bg-warning/10 p-3 text-xs text-warning">
              <p className="font-medium">Channel encryption key not configured on this server.</p>
              <p className="mt-1 text-muted">
                Set <code className="font-mono text-text">NOTIFICATIONS_ENCRYPTION_KEY</code> in
                your environment before adding channels. See{" "}
                <code className="font-mono text-text">docs/SETUP.md</code>.
              </p>
            </div>
          ) : null}

          {/* 1. Connected channels */}
          <section aria-labelledby="channels-heading" className="space-y-3">
            <h3
              id="channels-heading"
              className="font-mono text-xs font-medium tracking-wide text-muted uppercase"
            >
              Connected channels
            </h3>

            {channels.length === 0 ? (
              <div
                data-testid="channels-empty-state"
                className="rounded-md border border-border bg-surface-2 p-4 font-mono text-xs text-muted"
              >
                <span className="text-accent">$ </span>No channels connected yet. Add Telegram,
                Discord, email, or browser push below so contest reminders reach your phone.
              </div>
            ) : (
              <ul className="space-y-2" data-testid="channels-list">
                {channels.map((channel) => {
                  const meta = CHANNEL_META[channel.type];
                  const Icon = meta.icon;
                  const isAutoDisabled = !channel.enabled && Boolean(channel.disabledReason);
                  const isPaused = !channel.enabled && !channel.disabledReason;
                  const isActive = channel.enabled && Boolean(channel.verifiedAt);

                  return (
                    <li
                      key={channel.id}
                      data-testid={`channel-row-${channel.type}`}
                      className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface-2 p-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Icon aria-hidden={true} className="size-4 shrink-0 text-accent" />
                          <span className="text-sm font-medium text-text">{meta.label}</span>
                          <span className="truncate font-mono text-xs text-muted">
                            {channel.hint}
                          </span>
                          {isAutoDisabled ? (
                            <Badge tone="danger" data-testid={`channel-status-${channel.type}`}>
                              <AlertTriangle aria-hidden="true" className="size-3" />
                              <span>
                                {channel.failureCount >=
                                REMINDER_CONFIG.channelDisableFailureThreshold
                                  ? "Disabled after 3 failed sends"
                                  : "Disabled"}
                              </span>
                            </Badge>
                          ) : isPaused ? (
                            <Badge tone="muted" data-testid={`channel-status-${channel.type}`}>
                              <PauseCircle aria-hidden="true" className="size-3" />
                              <span>Paused</span>
                            </Badge>
                          ) : isActive ? (
                            <Badge tone="success" data-testid={`channel-status-${channel.type}`}>
                              <CheckCircle2 aria-hidden="true" className="size-3" />
                              <span>Active</span>
                            </Badge>
                          ) : (
                            <Badge tone="warning" data-testid={`channel-status-${channel.type}`}>
                              <Clock aria-hidden="true" className="size-3" />
                              <span>Not verified</span>
                            </Badge>
                          )}
                        </div>
                        {channel.disabledReason ? (
                          <p className="text-xs text-danger">{channel.disabledReason}</p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={testingChannelId === channel.id}
                          data-testid={`channel-test-${channel.type}`}
                          onClick={() => {
                            void handleSendTest(channel);
                          }}
                        >
                          <Send aria-hidden="true" className="size-3.5" />
                          <span>{testingChannelId === channel.id ? "Sending…" : "Send test"}</span>
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          aria-pressed={channel.enabled}
                          disabled={togglingChannelId === channel.id}
                          data-testid={`channel-toggle-${channel.type}`}
                          onClick={() => {
                            void handleToggleChannel(channel);
                          }}
                        >
                          <span>{channel.enabled ? "Pause" : "Enable"}</span>
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Remove ${meta.label} channel`}
                          data-testid={`channel-remove-${channel.type}`}
                          onClick={() => {
                            handleRemoveChannel(channel);
                          }}
                        >
                          <Trash2 aria-hidden="true" className="size-3.5 text-danger" />
                          <span className="sr-only">Remove</span>
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 2. Add a channel */}
          <section aria-labelledby="add-channel-heading" className="space-y-3">
            <h3
              id="add-channel-heading"
              className="font-mono text-xs font-medium tracking-wide text-muted uppercase"
            >
              Add a channel
            </h3>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {/* Telegram */}
              <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-bg p-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Send aria-hidden="true" className="size-4 text-accent" />
                    <span className="text-sm font-medium text-text">Telegram bot</span>
                  </div>
                  <p className="text-xs text-muted">
                    Link your Telegram chat via a one-time deep link.
                  </p>
                </div>

                {!availability.telegram ? (
                  <p className="font-mono text-xs text-muted">
                    Not set up on this server. See <code className="text-text">docs/SETUP.md</code>.
                  </p>
                ) : telegramLink ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild size="sm" variant="default" data-testid="telegram-deeplink">
                        <a href={telegramLink} target="_blank" rel="noopener noreferrer">
                          <ExternalLink aria-hidden="true" className="size-3.5" />
                          <span>Open in Telegram</span>
                        </a>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          void navigator.clipboard.writeText(telegramLink).then(() => {
                            setTelegramCopied(true);
                            window.setTimeout(() => {
                              setTelegramCopied(false);
                            }, 2000);
                          });
                        }}
                      >
                        {telegramCopied ? (
                          <Check aria-hidden="true" className="size-3.5 text-success" />
                        ) : (
                          <Copy aria-hidden="true" className="size-3.5" />
                        )}
                        <span>{telegramCopied ? "Copied" : "Copy link"}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        data-testid="telegram-check-status"
                        onClick={() => {
                          void handleCheckTelegramNow();
                        }}
                      >
                        Check status
                      </Button>
                    </div>
                    <p className="font-mono text-xs text-muted">
                      Waiting for <code className="text-text">/start</code> confirmation (expires in
                      10 min)…
                    </p>
                  </div>
                ) : (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={startingTelegram}
                      data-testid="add-telegram-channel"
                      onClick={() => {
                        void handleStartTelegram();
                      }}
                    >
                      <Send aria-hidden="true" className="size-3.5" />
                      <span>{startingTelegram ? "Creating link…" : "Link Telegram"}</span>
                    </Button>
                  </div>
                )}
              </div>

              {/* Discord */}
              <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-bg p-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <MessageSquare aria-hidden="true" className="size-4 text-accent" />
                    <span className="text-sm font-medium text-text">Discord webhook</span>
                  </div>
                  <p className="text-xs text-muted">
                    Paste a channel webhook URL. We send a test message on save.
                  </p>
                </div>

                {!availability.discord ? (
                  <p className="font-mono text-xs text-muted">
                    Not set up on this server. See <code className="text-text">docs/SETUP.md</code>.
                  </p>
                ) : (
                  <form
                    onSubmit={(e) => {
                      void handleAddDiscord(e);
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <label htmlFor="discord-webhook-input" className="sr-only">
                      Discord webhook URL
                    </label>
                    <Input
                      id="discord-webhook-input"
                      type="url"
                      required
                      placeholder="https://discord.com/api/webhooks/..."
                      value={discordUrl}
                      onChange={(e) => {
                        setDiscordUrl(e.target.value);
                      }}
                      data-testid="discord-webhook-input"
                      className="min-w-0 flex-1 font-mono text-xs"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="secondary"
                      disabled={savingDiscord || !discordUrl.trim()}
                      data-testid="add-discord-channel"
                    >
                      <span>{savingDiscord ? "Testing…" : "Save & test"}</span>
                    </Button>
                  </form>
                )}
              </div>

              {/* Email */}
              <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-bg p-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Mail aria-hidden="true" className="size-4 text-accent" />
                    <span className="text-sm font-medium text-text">Email</span>
                  </div>
                  <p className="text-xs text-muted">
                    Sends reminders to your signed-in account email address only.
                  </p>
                </div>

                {!availability.email ? (
                  <p className="font-mono text-xs text-muted">
                    Not set up on this server. See <code className="text-text">docs/SETUP.md</code>.
                  </p>
                ) : accountEmailState.status !== "deliverable" ? (
                  <div
                    data-testid="email-unavailable-state"
                    className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning"
                  >
                    {accountEmailState.status === "private_noreply"
                      ? "Your sign-in account uses a private noreply address. Email reminders cannot deliver there — use Telegram, Discord, or browser push instead."
                      : "Your sign-in account has no email address. Use Telegram, Discord, or browser push instead."}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-muted">
                      {accountEmailState.maskedEmail}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={savingEmail}
                      data-testid="add-email-channel"
                      onClick={() => {
                        void handleAddEmail();
                      }}
                    >
                      <Mail aria-hidden="true" className="size-3.5" />
                      <span>
                        {savingEmail
                          ? "Sending test…"
                          : hasEmailChannel
                            ? "Re-verify email"
                            : "Enable & test"}
                      </span>
                    </Button>
                  </div>
                )}
              </div>

              {/* Web Push */}
              <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-bg p-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <BellRing aria-hidden="true" className="size-4 text-accent" />
                    <span className="text-sm font-medium text-text">Browser push</span>
                  </div>
                  <p className="text-xs text-muted">
                    Native push alerts on desktop and mobile. On iOS Safari, add Cockpit to your
                    Home Screen first.
                  </p>
                </div>

                {!availability.webpush ? (
                  <p className="font-mono text-xs text-muted">
                    Not set up on this server. See <code className="text-text">docs/SETUP.md</code>.
                  </p>
                ) : (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={savingWebPush}
                      data-testid="add-webpush-channel"
                      onClick={() => {
                        void handleAddWebPush();
                      }}
                    >
                      <BellRing aria-hidden="true" className="size-3.5" />
                      <span>{savingWebPush ? "Enabling…" : "Enable on this device"}</span>
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 3. Preferences */}
          <form
            onSubmit={(e) => {
              void handleSavePrefs(e);
            }}
            aria-labelledby="reminder-prefs-heading"
            className="space-y-4 border-t border-border pt-4"
          >
            <h3
              id="reminder-prefs-heading"
              className="font-mono text-xs font-medium tracking-wide text-muted uppercase"
            >
              Schedule &amp; quiet hours ({timezone})
            </h3>

            {/* Master Contest Reminders switch */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-text">Contest reminders</p>
                <p className="text-xs text-muted">
                  On by default for all upcoming Codeforces rounds. Mute individual contests from{" "}
                  <code className="font-mono text-text">/contests</code>.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.contestRemindersEnabled}
                aria-label="Contest reminders master switch"
                data-testid="prefs-master-contest-switch"
                onClick={() => {
                  setPrefs((prev) => ({
                    ...prev,
                    contestRemindersEnabled: !prev.contestRemindersEnabled,
                  }));
                }}
                className={cn(
                  "inline-flex min-h-9 items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
                  prefs.contestRemindersEnabled
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-2 text-muted",
                )}
              >
                {prefs.contestRemindersEnabled ? (
                  <>
                    <CheckCircle2 aria-hidden="true" className="size-3.5" />
                    <span>On</span>
                  </>
                ) : (
                  <>
                    <PauseCircle aria-hidden="true" className="size-3.5" />
                    <span>Off</span>
                  </>
                )}
              </button>
            </div>

            {/* Contest offsets */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-text">Remind me before contest start</p>
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Contest reminder offsets"
              >
                {REMINDER_CONFIG.contestOffsetPresetsMinutes.map((minutes) => {
                  const selected = prefs.contestMinutesBefore.includes(minutes);
                  return (
                    <button
                      key={minutes}
                      type="button"
                      aria-pressed={selected}
                      disabled={!prefs.contestRemindersEnabled}
                      data-testid={`prefs-offset-${String(minutes)}`}
                      onClick={() => {
                        handleToggleOffset(minutes);
                      }}
                      className={cn(
                        "min-h-9 rounded-md border px-3 py-1.5 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50",
                        selected
                          ? "border-accent bg-accent/15 text-accent"
                          : "border-border bg-bg text-muted hover:border-border-strong hover:text-text",
                      )}
                    >
                      {formatOffsetLabel(minutes)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Hackathon deadline reminders */}
            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-text">Hackathon deadline reminders</p>
                  <p className="text-xs text-muted">
                    Alerts for open deadlines on active cards in{" "}
                    <code className="font-mono text-text">/hackathons</code>.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.deadlineRemindersEnabled}
                  aria-label="Hackathon deadline reminders switch"
                  data-testid="prefs-deadline-switch"
                  onClick={() => {
                    setPrefs((prev) => ({
                      ...prev,
                      deadlineRemindersEnabled: !prev.deadlineRemindersEnabled,
                    }));
                  }}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
                    prefs.deadlineRemindersEnabled
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-border bg-surface-2 text-muted",
                  )}
                >
                  {prefs.deadlineRemindersEnabled ? (
                    <>
                      <CheckCircle2 aria-hidden="true" className="size-3.5" />
                      <span>On</span>
                    </>
                  ) : (
                    <>
                      <PauseCircle aria-hidden="true" className="size-3.5" />
                      <span>Off</span>
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-text">Remind me before hackathon deadline</p>
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label="Hackathon deadline reminder offsets"
                >
                  {REMINDER_CONFIG.deadlineOffsetPresetsHours.map((hours) => {
                    const selected = prefs.deadlineHoursBefore.includes(hours);
                    return (
                      <button
                        key={hours}
                        type="button"
                        aria-pressed={selected}
                        disabled={!prefs.deadlineRemindersEnabled}
                        data-testid={`prefs-deadline-offset-${String(hours)}`}
                        onClick={() => {
                          handleToggleDeadlineOffset(hours);
                        }}
                        className={cn(
                          "min-h-9 rounded-md border px-3 py-1.5 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50",
                          selected
                            ? "border-accent bg-accent/15 text-accent"
                            : "border-border bg-bg text-muted hover:border-border-strong hover:text-text",
                        )}
                      >
                        {hours === 168 ? "7 d" : `${String(hours)} h`}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Daily upsolve nudge + Streak-at-risk nudge + Quiet hours */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="prefs-nudge-time" className="block text-xs font-medium text-text">
                  Daily upsolve nudge
                </label>
                <p className="text-xs text-muted">
                  Sent only when your upsolve queue is not empty.
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    id="prefs-nudge-time"
                    type="time"
                    value={prefs.dailyNudgeTime ?? ""}
                    onChange={(e) => {
                      setPrefs((prev) => ({
                        ...prev,
                        dailyNudgeTime: e.target.value ? e.target.value : null,
                      }));
                    }}
                    data-testid="prefs-nudge-time"
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={prefs.dailyNudgeTime === null}
                    data-testid="prefs-nudge-off"
                    onClick={() => {
                      setPrefs((prev) => ({ ...prev, dailyNudgeTime: null }));
                    }}
                  >
                    Off
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="prefs-streak-nudge-time"
                  className="block text-xs font-medium text-text"
                >
                  Streak-at-risk nudge
                </label>
                <p className="text-xs text-muted">
                  Sent only when you have no activity points yet today and today is not protected.
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    id="prefs-streak-nudge-time"
                    type="time"
                    value={prefs.streakNudgeTime ?? ""}
                    onChange={(e) => {
                      setPrefs((prev) => ({
                        ...prev,
                        streakNudgeTime: e.target.value ? e.target.value : null,
                      }));
                    }}
                    data-testid="prefs-streak-nudge-time"
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={prefs.streakNudgeTime === null}
                    data-testid="prefs-streak-nudge-off"
                    onClick={() => {
                      setPrefs((prev) => ({ ...prev, streakNudgeTime: null }));
                    }}
                  >
                    Off
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <span className="block text-xs font-medium text-text">Quiet hours</span>
                <p className="text-xs text-muted">
                  Reminders falling inside this window are skipped.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="prefs-quiet-start" className="sr-only">
                    Quiet hours start
                  </label>
                  <Input
                    id="prefs-quiet-start"
                    type="time"
                    value={prefs.quietStart ?? ""}
                    onChange={(e) => {
                      setPrefs((prev) => ({
                        ...prev,
                        quietStart: e.target.value ? e.target.value : null,
                      }));
                    }}
                    data-testid="prefs-quiet-start"
                    className="w-28 font-mono text-xs"
                  />
                  <span className="font-mono text-xs text-muted">to</span>
                  <label htmlFor="prefs-quiet-end" className="sr-only">
                    Quiet hours end
                  </label>
                  <Input
                    id="prefs-quiet-end"
                    type="time"
                    value={prefs.quietEnd ?? ""}
                    onChange={(e) => {
                      setPrefs((prev) => ({
                        ...prev,
                        quietEnd: e.target.value ? e.target.value : null,
                      }));
                    }}
                    data-testid="prefs-quiet-end"
                    className="w-28 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={prefs.quietStart === null && prefs.quietEnd === null}
                    data-testid="prefs-quiet-clear"
                    onClick={() => {
                      setPrefs((prev) => ({ ...prev, quietStart: null, quietEnd: null }));
                    }}
                  >
                    Clear
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                variant="default"
                disabled={savingPrefs}
                data-testid="prefs-save"
              >
                {savingPrefs ? "Saving…" : "Save preferences"}
              </Button>
            </div>
          </form>
        </div>
      </Panel>
    </div>
  );
}
