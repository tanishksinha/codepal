# Architecture Overview (`docs/ARCHITECTURE.md`)

## 1. Repository Layout

```text
.
├── docs/
│   ├── SPEC.md             # Product & technical specification
│   ├── DECISIONS.md        # Architectural decision log
│   ├── SETUP.md            # Accounts, keys, local stack & free-tier caveats
│   └── ARCHITECTURE.md     # System structure & boundaries
├── src/
│   ├── app/
│   │   ├── (public)/       # Public landing page (/) with OAuth sign-in
│   │   ├── (onboarding)/   # Onboarding steps 2-3 & terminal first-sync screen
│   │   ├── (app)/          # Signed-in AppShell layout & routes (/today, /contests, /upsolve, ...)
│   │   ├── actions/        # Zod-validated server actions (onboarding, upsolve)
│   │   ├── api/            # /api/sync, /api/cf/handle, /api/cron/[job], /api/ics/*
│   │   ├── auth/           # OAuth server action, /auth/callback, /auth/signout
│   │   ├── globals.css     # Tailwind v4 @theme mapping tokens to utilities
│   │   └── layout.tsx      # Self-hosted Inter & JetBrains Mono fonts
│   ├── components/
│   │   ├── features/       # Feature UI (onboarding, contests, upsolve, today)
│   │   ├── providers/      # TanStack Query, Toast, lazy sync & offline/error state
│   │   ├── shell/          # AppShell, IconRail, TopBar, SyncStatus, SourceBanner, BottomTabBar
│   │   └── ui/             # Panel, Button, Badge, Input, Popover, Toast, Tooltip, DropdownMenu, Avatar, Skeleton
│   ├── config/
│   │   ├── brand.ts        # Single source of truth for product name & mark
│   │   └── upsolve.ts      # Upsolve priority scoring constants
│   ├── env/
│   │   ├── schema.ts       # Zod schemas for client & server environment variables
│   │   ├── client.ts       # Browser-safe NEXT_PUBLIC_* env access
│   │   └── server.ts       # server-only Upstash & secret env access
│   ├── lib/
│   │   ├── auth/           # Redirect sanitization & CSRF same-origin check
│   │   ├── contests/       # ContestSource interface + countdown/formatting helpers
│   │   ├── db/             # Generated Supabase Database types & typed read queries
│   │   ├── ics/            # RFC 5545 .ics builder & Google Calendar render URLs
│   │   ├── integrations/   # External API clients (codeforces) with zod + limiter
│   │   ├── net/            # Redis/Memory slot limiter, cache, retry, route rate-limiter
│   │   ├── supabase/       # @supabase/ssr browser, server, proxy & server-only admin clients
│   │   ├── sync/           # Resumable sync state machine & slice runner
│   │   └── upsolve/        # Pure upsolve selection, priority, reconcile & banner logic
│   ├── styles/
│   │   └── tokens.css      # Design system CSS variables (only file with raw hex values)
│   └── proxy.ts            # Next.js 16 request proxy (session refresh, route guard, CSP)
├── workers/
│   └── cf-sync.ts          # Scheduled cron backstop entry point
├── supabase/
│   ├── config.toml         # Local Supabase CLI stack configuration
│   └── migrations/         # SQL migrations with RLS enabled & forced on every table
└── tests/
    ├── fixtures/           # Real API response fixtures (codeforces)
    ├── unit/               # Fast pure-logic & component tests (no Docker)
    ├── integration/        # Real Postgres RLS & Redis Lua tests
    ├── smoke/              # Optional live-API smoke tests behind manual flags
    └── e2e/                # Playwright end-to-end flows, responsive checks & axe scans
```

## 2. Security & Data Boundaries

- **Row Level Security Everywhere:** Every table in `public` has both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. `tests/integration/rls.coverage.test.ts` queries `pg_class` directly and fails CI if any table is ever created without both flags.
- **Defense-in-Depth Auth Guard:** `src/proxy.ts` intercepts all page requests, refreshes the Supabase session cookie, and redirects unauthenticated visitors away from protected routes. `src/app/(app)/layout.tsx` independently verifies `supabase.auth.getUser()` on the server before rendering the shell.
- **Server-Only Secrets:** `src/env/server.ts` and `src/lib/net/redis.ts` import `server-only` so Upstash credentials can never be bundled into client JavaScript.
- **Token-Only Styling:** `src/app/globals.css` resets `--color-*: initial` to disable Tailwind's built-in color palette, exposing only the semantic tokens defined in `src/styles/tokens.css`. `tests/unit/tokens.test.ts` fails if any component or route contains a raw color literal.
