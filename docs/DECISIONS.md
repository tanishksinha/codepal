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
