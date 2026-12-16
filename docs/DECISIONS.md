# Architecture & Product Decisions (`docs/DECISIONS.md`)

This log records engineering and product decisions made where the spec left room for interpretation, external tooling evolved, or phase scoping required a clean boundary.

---

## D-001: Node.js 26 LTS & Vercel Runtime Support (Phase 0)

- **Context:** The local environment runs Node `v26.5.0` (Active LTS). We verified Vercel's official runtime documentation (`https://vercel.com/docs/functions/runtimes/node-js/node-js-versions`).
- **Finding:** Vercel officially supports `26.x` (the default for new projects), `24.x`, and `22.x` for both builds and Vercel Functions. Node 26 no longer bundles `corepack`.
- **Decision:** Pin `"engines": { "node": "26.x" }` and `"packageManager": "pnpm@12.21.0"` in `package.json`, `.nvmrc` to `26`, and install `pnpm` directly in CI and local setup.

## D-002: Next.js 16 `src/proxy.ts` Replaces `middleware.ts` (Phase 0)

- **Context:** Next.js 16 renamed the request-interception convention from `middleware.ts` to `proxy.ts` (exporting `proxy`).
- **Decision:** Implement route protection, Supabase session refresh, and security headers in `src/proxy.ts` backed by `src/lib/supabase/proxy.ts`, plus a second server-side auth check in `src/app/(app)/layout.tsx`.

## D-003: Supabase Publishable & Secret Keys (Phase 0)

- **Context:** Supabase replaced legacy `anon` and `service_role` JWT keys with `sb_publishable_...` and `sb_secret_...` keys.
- **Decision:** Use `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in client/server SSR clients and `SUPABASE_SECRET_KEY` only in server-side integration tests and future background workers.

## D-004: `--text-muted` Lightened for WCAG 2.2 AA Contrast on All Surfaces (Phase 0)

- **Context:** Section 9 specifies `--text-muted: #7982a9` and notes: _"lighten it if contrast on --bg is below 4.5:1"_. While `#7982a9` passes on `--bg` (`#1a1b26` at `4.54:1`), muted text is primarily rendered inside panels (`--surface: #1f2335`, `4.13:1`) and cards/chips (`--surface-2: #24283b`, `3.87:1`), which would fail WCAG AA.
- **Decision:** Lighten `--text-muted` to `#8a93bf`, achieving `5.70:1` on `--bg`, `5.19:1` on `--surface`, and `4.86:1` on `--surface-2`. Enforce this via `tests/unit/tokens.test.ts`.

## D-005: App Shell Reserved Slots Without Non-Functional Stubs (Phase 0)

- **Context:** Section 10 places a sync status label, `Ctrl+K` hint, and streak count inside the shell. Building non-interactive placeholders in Phase 0 would violate the rule against stubs.
- **Decision:** Render empty layout-preserving slots (`data-slot="topbar-reserved"` and `data-slot="rail-streak-reserved"`) so later phases populate them with zero layout shift. Place Sign Out and Settings inside the user avatar menu.

## D-006: Minimal `profiles` Schema in Phase 0 (Phase 0)

- **Context:** Section 7 lists feature-specific columns on `profiles` (`cf_handle`, `github_username`, `upsolve_*`, etc.).
- **Decision:** Start `public.profiles` in Phase 0 with `id`, `display_name`, `timezone` (default `'Asia/Kolkata'`), `created_at`, and `updated_at`, with `ENABLE` and `FORCE ROW LEVEL SECURITY` and column-level `UPDATE (display_name, timezone)` grants to `authenticated`. Each subsequent phase adds its own columns and extends grants, guarded by `tests/integration/rls.coverage.test.ts`.

## D-007: Isolated Test Layers & Local E2E Without Docker (Phase 0)

- **Context:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` must run without Docker. Real OAuth logins with GitHub and Google cannot run headless in CI.
- **Decision:**
  1. `pnpm test` runs fast unit/component tests (`tests/unit/**`) using `FakeClock`, `MemorySlotStore`, `MemoryCacheStore`, and MSW.
  2. `pnpm test:integration` runs database RLS (`rls.profiles.test.ts`, `rls.coverage.test.ts`) and Redis Lua concurrency tests (`redis-lua.test.ts`) against real Supabase Postgres and Redis containers.
  3. `pnpm test:e2e` runs Playwright against the production Next.js build (`pnpm start`) and a lightweight mock Auth/PostgREST/Upstash server (`tests/e2e/mock-backend.mjs`) to exercise the full PKCE OAuth redirect, callback cookie exchange, protected routes, responsive breakpoints, and `axe` accessibility scans.
  4. Email auth is enabled only in `supabase/config.toml` for local integration tests (`auth.admin.createUser` + `signInWithPassword`) and must be disabled in hosted Supabase production (documented in `docs/SETUP.md`).

---

## D-008: Trimmed Codeforces Fixtures & Cache Storage Strategy (Phase 1)

- **Context:** `problemset.problems` returns ~2.3 MB of JSON and `contest.list` returns ~415 KB. Committing raw multi-MB fixtures bloats git, and storing multi-MB payloads directly in Upstash Redis exceeds free-tier value-size efficiency.
- **Decision:**
  1. Capture real responses from all five Codeforces endpoints (`contest.list`, `problemset.problems`, `user.info`, `user.status`, `user.rating`, plus a real not-found reply) via `scripts/capture-cf-fixtures.ts` through the 2.2 s limiter, and deterministically trim `contest.list.json` and `problemset.problems.json` to keep all upcoming contests, recent finished contests, unrated problems, and every contest referenced by the user fixtures.
  2. Cache `user.info` in Redis for 1 hour via `getOrFetch`. Store `contest.list` (10 min) and `problemset.problems` (24 h) in Postgres (`cf_contests`, `cf_problems`) and store only lightweight `fetchedAt` freshness markers in Redis.

## D-009: First-Sync Progress Reporting Without Known Total (Phase 1)

- **Context:** Section 8.8 gives the progress example `"fetching submissions 1,200 / 3,480"`, but Codeforces `user.status` does not return a total submission count in advance.
- **Decision:** Show `"fetching submissions 1,500 …"` while pages are being fetched and switch to `"fetching submissions 3,480 / 3,480"` once the final page arrives. Never invent or guess a total.

## D-010: Personal ICS Calendar Feed Scope in Phase 1 (Phase 1)

- **Context:** Section 8.1 specifies that `/api/ics/[token].ics` returns upcoming contests the user follows plus saved hackathon deadlines. Per-contest follow toggles and hackathon cards arrive in later phases.
- **Decision:** In Phase 1, `/api/ics/[token]` (with or without `.ics`) serves all upcoming `BEFORE` Codeforces contests with stable `UID` (`cf-<id>@cockpit`) and `-PT1H` / `-PT10M` `VALARM` entries.

## D-011: `profiles.cf_handle` Server-Only Updates (Phase 1)

- **Context:** Changing a user's Codeforces handle must atomically clear `cf_submissions`, delete non-solved `upsolve_items`, and reset `sync_state` so stale history from a previous handle never contaminates the queue.
- **Decision:** Do **not** grant `UPDATE` on `profiles.cf_handle` (or server-cached `cf_rating`, `cf_max_rating`, `cf_rank`, `cf_avatar`, `last_active_at`) to `authenticated`. Handle writes go exclusively through server actions (`src/app/actions/onboarding.ts`) using the service-role admin client after applying `planHandleChange()`. `github_username` and `onboarding_done` remain client-updatable. Enforced by `tests/integration/rls.codeforces.test.ts`.

## D-012: Manual-Dispatch Cron Workflow Until Deployment URL Exists (Phase 1)

- **Context:** Section 6 prefers Supabase `pg_cron` calling `/api/cron/cf-sync` with `CRON_SECRET`, with GitHub Actions as fallback. Running a 30-minute GitHub Actions schedule before a production URL exists would fail continuously.
- **Decision:** Configure `.github/workflows/cron.yml` as `workflow_dispatch`-only and skip cleanly when `APP_URL` or `CRON_SECRET` secrets are unset. Document the `pg_cron` + `pg_net` SQL in `docs/SETUP.md` as the primary production scheduler.

## D-013: Authenticated `/api/cf/handle` Endpoint (Phase 1)

- **Context:** Live handle validation in onboarding calls `user.info` through the global 2.2 s Codeforces limiter. Leaving it unauthenticated would allow anonymous callers to exhaust the shared limiter quota.
- **Decision:** Require a signed-in Supabase session (`401` when unauthenticated) on `GET /api/cf/handle` in addition to both IP and per-user rate limits and the 1-hour Redis cache.

## D-014: Phase 1 E2E Against Local Supabase + Fixture Codeforces Server (Phase 1)

- **Context:** Section 15 asks for Playwright flows against mocked external APIs while verifying RLS, sync resumability, idempotency, auto-solve, and the 2-second Codeforces limiter.
- **Decision:** Keep unit tests on MSW (`tests/unit/integrations/codeforces.test.ts`) and Phase 0 smoke tests on `tests/e2e/mock-backend.mjs`. Run Phase 1 E2E (`playwright.cf.config.ts`) against local Docker Supabase (real Postgres + real RLS) + local Redis + a local fixture Codeforces HTTP server (`tests/e2e/cf-fixture-server.mjs`) that records outbound API timestamps and supports toggling outage/new-solve states. Keep local-stack keys in `.env.local.test` (gitignored) so `.env.local` remains untouched for the hosted project.

---

## D-015: Curated CSES Core Seed Verification & Sync Strategy (Phase 2)

- **Context:** Section 7 & 8.3 require seeding `cses_problems` from a hand-checked JSON file of ~60 core CSES tasks in learning order without scraping `cses.fi`.
- **Verification method (checked 2026-12-14):** Curated 60 core tasks in progressive learning order across Introductory Problems (10), Sorting and Searching (10), Dynamic Programming (11), Graph Algorithms (11), Range Queries (7), Tree Algorithms (6), and Mathematics (5) in `supabase/seed/cses_problems.json`. Every `task_id`, exact title, and `https://cses.fi/problemset/task/<task_id>` URL was checked against the public CSES Problem Set via web search on `2026-12-14` (notably catching that task `1638` is titled `Grid Paths I` and confirming `1675` is `Road Reparation`). No scraper exists in the repo.
- **Decision:** Store the canonical list in `supabase/seed/cses_problems.json`, include the identical idempotent `INSERT ... ON CONFLICT (task_id) DO UPDATE` in `supabase/migrations/20261215000000_daily_trio.sql` so both local `pnpm db:reset` and hosted `supabase db push` populate `cses_problems` automatically, provide `pnpm db:seed` (`scripts/seed-cses.ts`) for re-seeding from JSON, and enforce exact JSON-to-SQL parity in `tests/unit/trio/cses-seed.test.ts`.

## D-016: Command Palette Scope & Deferred Phase Actions (Phase 2)

- **Context:** Section 8.6 lists Command Palette actions and search sources spanning later phases (`Add hackathon by link`, `Log activity`, `Toggle exam mode`, `Export my data`, hackathon card search), while `AGENTS.md` forbids stubbing later phases.
- **Decision:** Populate Navigate with all six existing routes (`Today`, `Contests`, `Upsolve`, `Hackathons`, `Activity`, `Settings`) plus aliases (`cf`, `upsolve`, `hk`) and `g` chords; populate Actions with every live Phase 1/2 action (`Sync now`, `Download next contest (.ics)` via `ics`, `Rotate calendar token`, `Toggle Daily Trio tags`, `Keyboard shortcuts`, and focused-row upsolve verbs like `snooze`/`solve`/`dismiss`/`open`); populate Search with upsolve items, upcoming contests, and today's Daily Trio. Omit Phase 3–5 actions until their phases ship so the palette has zero stubs.

## D-017: Server-Only Writes on `daily_trio` & CSES Category Spoiler Hiding (Phase 2)

- **Context:** Swap must work at most once per slot per day (`swapped = true`), and `show_trio_tags` defaults to `false` so tags do not spoil the problem approach.
- **Decision:**
  1. Grant only `SELECT` (own rows) on `public.daily_trio` to `authenticated` (with `ENABLE + FORCE RLS`), keeping creation, swap-once (`update ... where swapped = false and completed_at is null`), CSES completion, and sync auto-completion strictly server-side (`src/lib/db/trio.ts`, `src/app/actions/trio.ts`, `src/lib/sync/runner.ts`). Grant `SELECT, INSERT, DELETE` (own rows) on `public.cses_progress` and use `ON CONFLICT DO NOTHING` (`ignoreDuplicates: true`) for idempotent tick-off without granting `UPDATE`.
  2. Treat CSES categories (e.g., `"Dynamic Programming"`, `"Graph Algorithms"`) as spoiler tags controlled by `profiles.show_trio_tags` alongside Codeforces tags, revealing both when toggled on.
  3. On CSES swap, advance to the next undone task in `sort_order` after the current task; on CF tag exhaustion, apply a deterministic three-tier fallback (strict zero overlap with yesterday's tags → non-overlapping primary tag with minimum overlap → unconstrained band, expanding ±100 clamped at `>= 800` only if a rating band has zero eligible problems).

## D-018: Lazy Loading Overlays & `/today` 200 KB Gzipped JS Budget (Phase 2)

- **Context:** Section 14 caps `/today` at 200 KB gzipped JavaScript (fonts excluded) while requiring the Command Palette to open in under 100 ms.
- **Decision:**
  1. Lazy-load `CommandPalette` (`cmdk` + Radix `Dialog`) and `ShortcutHelpSheet` via `next/dynamic(..., { ssr: false })` inside `CommandProvider`, preloading their chunks and `/api/palette` data via `requestIdleCallback` after `window.load` (and on trigger hover/focus).
  2. Extract TanStack Query keys into `src/lib/query-keys.ts` so `TodayDashboard` never imports `UpsolveQueue` (which pulls `motion/react` and `Popover`), use CSS transitions for `/today`'s 200 ms strike-through and collapse, and lazy-load `ToastViewportLayer` and `UserMenuDropdown` on demand.
  3. Result verified in Playwright against production `next start`: `/today` initial load is **188.65 KB gzipped** (`129.06 KB` Next/React runtime + `59.59 KB` app chunks, under the 200 KB budget), lazy palette/shortcut chunks add **28.41 KB** on idle (`217.06 KB` total), and `Ctrl+K` opens in **~46–49 ms** (< 100 ms).
  4. **Headroom constraint for later phases:** `/today` currently has **~11 KB** of gzipped JS headroom below the 200 KB budget (`200 - 188.65 = 11.35 KB`). Because the Next/React runtime accounts for ~129 KB, the Phase 5 builder heatmap on `/today` **must be server-rendered (HTML/SVG in an RSC) or lazy-loaded (`next/dynamic`)** — never bundled eagerly with a heavy client charting library — to keep `/today` under 200 KB gzipped.

## D-019: Explicit `service_role` Table Grants for Hosted Supabase (Phase 2)

- **Context:** Migrations revoked table privileges from `anon, authenticated, public` before granting minimal privileges to `authenticated`. On local Docker Supabase, `service_role` retained table grants, but on hosted Supabase it hit `42501 permission denied` on every `public` table because Postgres checks table-level `GRANT`s before `BYPASSRLS`.
- **Decision:** Add `supabase/migrations/20261215120000_grant_service_role.sql` to explicitly grant `ALL` on all `public` tables (and `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role`) to `service_role`, and guard this invariant in `tests/integration/rls.coverage.test.ts`. Future migrations must also include explicit `grant all on table public.<name> to service_role;`.

## D-020: Synchronous Sync Lease Acquisition Before Returning `202` (Post-Phase 2)

- **Context:** `POST /api/sync` previously returned `202 { accepted: true, status: "running" }` and deferred both lease acquisition and slice execution into Next.js `after()`. Clients polling `GET /api/sync` right after `202` could observe stale `status: "idle"` before `after()` wrote `"running"` (and `runCodeforcesSyncSlice` also prematurely wrote `status: "idle"` before final reconciliation and `last_synced_at` update).
- **Decision:** Extract `acquireCodeforcesSyncLease()` in `src/lib/sync/runner.ts` and call it synchronously in `POST /api/sync` (and expired-lease resume in `GET /api/sync`) so `sync_state` is persisted as `status = 'running'` with a live `lease_until` before `202` is sent; pass the pre-acquired lease into `runCodeforcesSyncSlice()` inside `after()`, and transition `status` to `'idle'` only in the final write together with `last_synced_at`. Guard with `tests/unit/sync/sync-route.test.ts` and belt-and-braces `lastSyncedAt` advancement checks in E2E manual-sync waits.

---

## D-021: Deferred Notification Preference Columns Per Phase (Phase 3)

- **Context:** SPEC §7 lists `deadline_hours_before` (hackathons) and `streak_nudge_time` (activity streaks) on `notification_prefs`, while `AGENTS.md` forbids building or stubbing later-phase features.
- **Decision:** Create `notification_prefs` in Phase 3 with `contest_reminders_enabled`, `contest_minutes_before`, `daily_nudge_time`, `quiet_start`, and `quiet_end`. Add `deadline_hours_before` in Phase 4 and `streak_nudge_time` in Phase 5 via their respective migrations.

## D-022: Outbox Status/Lease Columns, `SKIP LOCKED` Claim RPC, & Conditional Upsert (Phase 3)

- **Context:** SPEC §8.7 requires idempotent reminder generation via `dedupe_key`, `FOR UPDATE SKIP LOCKED` claiming, retry backoff up to 5 attempts, and dropping stale contest reminders (> 5 min late).
- **Decision:** Refine `notification_outbox` with `kind`, `status` (`pending | sent | dropped | failed`), `next_attempt_at`, and `locked_until`, and expose two `service_role`-only `SECURITY DEFINER` RPCs: `claim_due_notifications(p_limit, p_lease)` (preventing concurrent double-claims and recovering crashed workers after the 2-minute lease expires) and `upsert_pending_outbox_rows(p_rows)` (`ON CONFLICT (dedupe_key) DO UPDATE ... WHERE status = 'pending'`, updating rescheduled contests without mutating `sent`/`dropped` rows).

## D-023: AES-256-GCM AAD-Bound Channel Secrets & Static `select *` Guard (Phase 3)

- **Context:** SPEC §7 requires encrypting channel secrets in `notification_channels.config` with AES-GCM and never returning full secrets to the browser.
- **Decision:** Encrypt all channel configs (`discord` webhook URL, `telegram` chat ID, `email` address, `webpush` subscription) using AES-256-GCM with fresh 12-byte IVs, key-ID (`kid`) rotation via `NOTIFICATIONS_ENCRYPTION_KEY` / `NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS`, and `AAD = "${userId}:${type}"` so copied ciphertexts fail decryption across users or channel types. Store only a masked `hint` for UI display, exclude `config` from Postgres column-level `SELECT` grants to `authenticated` (verified in `tests/integration/rls.reminders.test.ts`), and enforce a static unit test (`tests/unit/reminders/no-channel-select-star.test.ts`) forbidding `select *` on `notification_channels` anywhere in `src/` or `workers/`.

## D-024: Sign-In Account Email Only for Email Reminders (Phase 3)

- **Context:** Allowing arbitrary recipient email addresses would require an email-ownership verification flow and create an abuse vector.
- **Decision:** In V1, email reminders (via Resend's free tier) send exclusively to the signed-in user's account email (`auth.users.email`). When the account has no email or uses a private noreply address (e.g., `@users.noreply.github.com`), Settings displays a clear non-actionable state recommending Telegram, Discord, or browser push.

## D-025: Contest Reminders Default On + Quiet Hours Skip (Phase 3)

- **Context:** The Phase 3 goal is "contest reminders reach me on my phone without me opening the app", while SPEC §8.1 includes a per-contest "Remind me" toggle and §8.7 includes quiet hours.
- **Decision:** Contest reminders default to **on** for all upcoming Codeforces rounds via a master `contest_reminders_enabled` switch (default `true`) in Settings, with the per-contest "Remind me" toggle (`contest_reminders`) acting as a per-contest mute (also honored by `/api/ics/[token]`). Reminders whose `send_at` falls inside `[quiet_start, quiet_end)` in `profiles.timezone` are **skipped** rather than deferred past the contest.

## D-026: Test Messages Bypass Outbox & Channel Failure Counter (Phase 3)

- **Context:** Users click "Send test" to verify channel configuration or debug a broken webhook; a failed manual test should not pollute `notification_outbox` or prematurely count toward the 3-consecutive-failure auto-disable rule.
- **Decision:** Test sends dispatch synchronously through the adapter (rate-limited to 5/min per user in Redis), do not insert outbox rows, and do not modify `failure_count`.

## D-027: `pg_cron` + Vault Primary Scheduler & Gated GitHub Actions Fallback (Phase 3)

- **Context:** SPEC §6 prefers Supabase `pg_cron` over GitHub Actions, and Vercel's current Hobby limit is 300 s under Fluid Compute (60 s legacy ceiling).
- **Decision:** Keep `export const maxDuration = 60` on `/api/cron/[job]/route.ts` with a 45 s dispatcher budget; document `pg_cron` + `pg_net` reading `CRON_SECRET` from Supabase Vault with `timeout_milliseconds := 55000` in `docs/SETUP.md`; and gate scheduled runs in `.github/workflows/cron.yml` (`*/5` reminders, `*/30` cf-sync) behind repository variable `CRON_FALLBACK == 'true'` at job level so zero GitHub Actions minutes are consumed while `pg_cron` is active.

---

## D-028: Unfurl Image Metadata Without Third-Party Browser Rendering (Phase 4)

- **Context:** SPEC §8.4 states `/api/unfurl` returns `title`, `description`, and `image`, while SPEC §14 enforces a strict Content-Security-Policy (`img-src` allows only known avatar origins, never wildcard `https:`). Rendering arbitrary third-party OpenGraph image URLs in the browser would either weaken CSP or trigger CSP violations and leak client referrers/IPs to untrusted hosts.
- **Decision:** `/api/unfurl` extracts and returns `image` (resolved HTTP(S) URL or `null`) in its JSON response, while the UI never renders third-party `<img>` elements from unfurled pages—displaying the verified source badge, title, description, and URL instead.

## D-029: Production Startup Guard for Test-Only Integration Overrides (Phase 4)

- **Context:** Local unit/integration tests may point `UNFURL_ALLOW_ORIGIN`, `CTFTIME_API_BASE`, or `DEVPOST_API_BASE` at local fixture servers, which must never be active in deployed environments.
- **Decision:** `parseServerEnv` throws immediately at startup if `UNFURL_ALLOW_ORIGIN`, `CTFTIME_API_BASE`, or `DEVPOST_API_BASE` is set whenever `NODE_ENV=production` or `VERCEL_ENV` is set, enforced by `tests/unit/env.test.ts`.

## D-030: DNS-Pinned SSRF Fetcher & Decoded 1 MB Cap (Phase 4)

- **Context:** Naive `fetch()` wrappers are vulnerable to DNS rebinding, redirect hops to link-local metadata endpoints (`169.254.169.254`), non-standard port probing, and gzip-bomb expansion past 1 MB.
- **Decision:** `src/lib/net/ssrf.ts` allows only `http:`/`https:` on ports `80` and `443`, blocks all non-global IPv4/IPv6 ranges and local hostnames, resolves all A/AAAA records and pins the socket directly to the validated IP, re-validates every manual redirect hop (max 5), sends zero `Cookie`/`Authorization` headers, accepts only `text/html`, enforces a 5-second total deadline, and applies the 1 MB (`1_048_576`-byte) cap to **decoded** bytes after decompression.

## D-031: Optional Devpost Adapter Behind Feature Flag (Phase 4)

- **Context:** SPEC §5 treats Devpost as an optional, best-effort source behind a feature flag (`FEATURE_OPPORTUNITIES_DEVPOST`, default `false`).
- **Decision:** Verified `https://devpost.com/robots.txt` permits crawling (`Disallow:` empty) and `https://devpost.com/api/hackathons` returns clean JSON without scraping HTML. Implemented `src/lib/integrations/devpost/client.ts` behind `FEATURE_OPPORTUNITIES_DEVPOST=true` (off by default), checking `robots.txt`, enforcing 1 req / 5 s, stripping HTML from `prize_amount`, never inventing timestamps, and isolating any failure into a per-source `"source unavailable"` indicator so CTFtime is never blocked. Also wrapped `syncSharedOpportunities(false)` in `workers/cf-sync.ts` in `try/catch` so opportunities refresh can never fail `cf-sync`.

## D-032: Deadline Reminder Dedupe Key Includes Target Timestamp (Phase 4)

- **Context:** Hackathon deadlines are frequently edited or extended after initial creation (sometimes even after an earlier `72 h` reminder has already been sent).
- **Decision:** Encode the deadline's due timestamp in the outbox key (`deadline:<deadlineId>:<dueEpochSec>:<hoursBefore>h:<userId>:<channelId>`). Re-running with the same `due_at` produces identical keys (zero duplicates via `upsert_pending_outbox_rows`); editing `due_at` deletes stale `pending` rows via `reconcileUserDeadlineOutbox()` and inserts fresh `pending` rows for the new due date without duplicating rows or losing reminders after an extension.

## D-033: Fractional Indexing Package & Pure Safe Markdown Renderer (Phase 4)

- **Context:** SPEC §8.4 requires fractional-index ordering for Kanban drag-and-drop and a sanitized Markdown preview for card notes (SPEC §14).
- **Decision:** Wrap the `fractional-indexing` package in `src/lib/hackathons/fractional-index.ts` (matching Postgres `COLLATE "C"` ordering, tested including reordering after deletes) and render Markdown notes via a pure AST-to-React renderer (`src/lib/hackathons/markdown.ts` + `MarkdownPreview`) with zero `dangerouslySetInnerHTML`, strict `http:`/`https:`/`mailto:` link allowlisting, and `rel="noopener noreferrer nofollow"` on all external links.

## D-034: `/today` JS Budget Headroom (~9.6 KB) & CI Gate (Phase 4)

- **Context:** Adding server-fetched hackathon deadlines and `DeadlineCountdownChip` to `/today`'s Up next rail increased initial `/today` JavaScript from `188.65 KB` (D-018) to **190.38 KB gzipped**, leaving **~9.6 KB** of headroom (`200 - 190.38 = 9.62 KB`) below SPEC §14's 200 KB cap.
- **Decision:** Enforce the 200 KB gzipped budget and a forbidden-module check (blocking `@dnd-kit`, `card-drawer`, `hackathon-board`, and `archive-drawer` from `/today`) in CI via `pnpm check:budget` (`scripts/check-today-budget.mjs`), alongside runtime verification in Playwright. Because only ~9.6 KB of headroom remains, **Phase 5's builder heatmap on `/today` must be server-rendered (HTML/SVG in an RSC) or lazy-loaded (`next/dynamic`)** — never eagerly bundled on the client.

---

## D-035: Server-Rendered Heatmaps & `/today` Budget at 187 KB (Phase 5a)

- **Context:** Phase 4 left only ~9.6 KB of gzipped JS headroom on `/today` (D-034). Phase 5a adds the 26-week builder heatmap, Up next Streak card, Cockpit density 3-column grid, always-visible Exam mode banner, sidebar streak indicator, and Command Palette `"Log activity"` / `"Toggle exam mode"` actions.
- **Decision:** Render `HeatmapView` as a pure Server Component (single inline SVG on `/today` with CSS containment to minimize DOM nodes and keep `Ctrl+K` open latency at ~53 ms via `flushSync` on the keystroke, and interactive 24×24 px WCAG 2.2 AA cells on `/activity`), render the `"Exam mode on"` banner in the server `AppShell`, lazy-load `LogActivityDialog` inside `CommandProvider` only when invoked, and keep `ActivityGridKeyboardNav` strictly on `/activity`. Deduplicated `TodayDashboard`'s upsolve list and added `activity-grid-interactive` and `log-activity-dialog` to `FORBIDDEN_MODULES` in `scripts/check-today-budget.mjs`. Result: `/today` initial JS is **187.04 KB gzipped** (12.96 KB headroom below 200 KB).

## D-036: Streak Freeze Month Cap, Exam Mode Auto-End & Toggle Semantics (Phase 5a)

- **Context:** SPEC §8.5 specifies 2 manual freezes per calendar month (within 24 h of the missed day ending) and exam/vacation date ranges that neither extend nor break streaks, without defining cross-month edge cases, overlapping freeze refunds, or open-ended exam toggle termination.
- **Decision:**
  1. **Month cap:** The 2-freeze monthly cap is counted against the **missed day's** calendar month (enforced both in `canApplyFreeze()` and atomically under a per-user transaction advisory lock in `public.apply_streak_freeze()`).
  2. **No freeze refunds:** If an exam range later overlaps an existing freeze, the freeze stays spent; the day is skipped once without breaking the streak.
  3. **Open-ended exam mode:** Toggling Exam mode on inserts an exam row with `end_day = null`, displays an always-visible `"Exam mode on"` banner in `AppShell`, and automatically caps protection at **60 calendar days inclusive** (`start_day + 59` is day 60; day 61 is unprotected). Toggling Exam mode off deletes a range that started today or trims an earlier range to `yesterday`, clearing the banner immediately while preserving past protected days.
  4. **Activity empty state:** SPEC §12 does not define activity empty-state copy; use `$ no activity yet. solve one, push one, or log one.` on `/activity` and `/today`.

## D-037: Manual Activity Bounds & Empty `search_path` on `SECURITY DEFINER` RPCs (Phase 5a)

- **Context:** Manual entries must stay between 1 and 3 points (SPEC §8.5), and `SECURITY DEFINER` Postgres functions must prevent search-path hijacking.
- **Decision:** Enforce `source <> 'manual' or points between 1 and 3` and `kind in ('study', 'exam_prep', 'project', 'reading')` via database `CHECK` constraints on `public.activity_events` alongside RLS limiting authenticated inserts/deletes to own `source = 'manual'` rows. Set `search_path = ''` on `public.apply_streak_freeze` and alter existing `public.claim_due_notifications` and `public.upsert_pending_outbox_rows` to `search_path = ''`, verified by `tests/integration/rls.activity.test.ts`.

## D-038: `GITHUB_API_BASE` Vercel Guard & Graceful Source Isolation (Phase 5a)

- **Context:** Local Playwright E2E runs against `next start` (`NODE_ENV=production`) with a local GraphQL fixture server, while Vercel preview/production deployments must never allow overriding the GitHub API origin.
- **Decision:** Reject `GITHUB_API_BASE` in `parseServerEnv` whenever `VERCEL_ENV` is set (`tests/unit/env.test.ts`). When `GITHUB_TOKEN` is unset or GitHub GraphQL fails, `syncGithubActivityForUser` records a per-source `sync_state` error (`github_not_configured` / `github_unavailable`) and displays a non-blocking banner on `/activity` and `gh unavailable` in `/today`'s status line without blocking Codeforces sync.

---

## D-039: User Data Export Redaction & Static Migration Coverage Guard (Phase 5b)

- **Context:** SPEC §8.8 requires exporting all user data as JSON from Settings and the Command Palette without exposing third-party credentials or revocable bearer tokens in downloaded files.
- **Decision:** `GET /api/export` runs via the authenticated RLS-enforced Supabase client, pages large tables (`cf_submissions`, `activity_events`) in 1,000-row chunks, and returns `Content-Disposition: attachment; filename="cockpit-export-YYYY-MM-DD.json"` with `Cache-Control: private, no-store`. `notification_channels` selects only `PUBLIC_CHANNEL_COLUMNS` (masked `hint`, never encrypted `config` ciphertext) and `ics_tokens` selects only `rotated_at, created_at, updated_at` (omitting `token`). `tests/unit/account/export.test.ts` parses every migration in `supabase/migrations/` and fails if any new `public` table is added without being classified in `EXPORTED_USER_TABLES` or `SHARED_CACHE_TABLES`, and statically asserts `src/lib/db/export.ts` never selects `ics_tokens.token` or `notification_channels.config`.

## D-040: Rate-Limited Account Deletion & Full Cascade Verification (Phase 5b)

- **Context:** SPEC §8.8 & §14 require permanent account and data deletion from Settings, protected against abuse and accidental triggers.
- **Decision:** `deleteMyAccount` (`src/app/actions/account.ts`) enforces strict Zod confirmation (`confirmation === "DELETE"`), applies tight sliding-window rate limits per IP and per user (`checkTightRateLimit` — 5 attempts / 15 min), deletes the auth identity via `supabaseAdmin.auth.admin.deleteUser(userId)` (relying on `ON DELETE CASCADE` across all 18 per-user tables), clears user-scoped Redis cooldown/rate-limit keys, and signs the session out. `tests/integration/account-delete.test.ts` seeds all 18 per-user tables and verifies zero rows remain across every table after deletion.

## D-041: Non-Blocking Warm-Cache Lighthouse Script (Phase 5b)

- **Context:** SPEC §14 sets a target of Lighthouse Performance `>= 95` on `/today` with a warm cache and LCP `< 1.5 s`, while full headless Lighthouse runs can be noisy on shared CI runners.
- **Decision:** Keep Lighthouse verification as a standalone, non-blocking script (`pnpm check:lighthouse` → `scripts/lighthouse-today.mjs`, not wired into `.github/workflows/ci.yml`). The script spawns a clean Chromium instance with an OS-assigned DevTools port (`--remote-debugging-port=0` to avoid Windows Hyper-V excluded port ranges), plants a temporary test-user session cookie over CDP, warms `/today`, disconnects Playwright, and runs Lighthouse with `disableStorageReset: true` on the desktop preset. Verified on local production build: **Performance 100/100**, **Accessibility 100/100**, **LCP 345 ms**, **CLS 0.0001**, **TBT 0 ms**, with `/today` initial JS at **188.13 KB gzipped** (`pnpm check:budget`).

## D-042: Minimal PWA Manifest & Generated Tokyo Night Icons (Phase 5b)

- **Context:** SPEC §8.7 (iOS Web Push requires Add to Home Screen) and Phase 5 call for a minimal PWA manifest without service-worker offline caching bloat.
- **Decision:** Keep `src/app/manifest.ts` lightweight (`display: "standalone"`, `start_url: "/today"`) and serve self-contained Tokyo Night `>_` PNG icons in `public/icons/` (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`), deterministically generated via `scripts/generate-pwa-icons.mjs` using Node's built-in `zlib`, and declared in both `manifest.ts` and `src/app/layout.tsx`.
