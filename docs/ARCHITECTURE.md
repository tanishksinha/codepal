# Architecture Overview (`docs/ARCHITECTURE.md`)

## 1. Repository Layout

```text
.
├── docs/
│   ├── SPEC.md             # Product & technical specification
│   ├── DECISIONS.md        # Architectural decision log
│   ├── SETUP.md            # Accounts, keys, env checklist, local stack & free-tier caveats
│   ├── ARCHITECTURE.md     # System structure & boundaries
│   └── screenshots/        # Seeded test-user screenshots embedded in README.md
├── public/
│   ├── icons/              # Generated Tokyo Night PWA icons (192, 512, maskable, apple-touch-icon)
│   └── sw.js               # Minimal Web Push service worker
├── scripts/
│   ├── check-today-budget.mjs  # CI gate: < 200 KB gzipped JS & forbidden modules on /today
│   ├── lighthouse-today.mjs    # Non-blocking warm-cache Lighthouse check on /today
│   ├── generate-pwa-icons.mjs  # Deterministic PNG icon generator (built-in zlib)
│   └── ...                     # CSES seed, VAPID generator, Telegram webhook setup
├── README.md               # Overview, screenshots, quickstart & verification scripts
├── src/
│   ├── app/
│   │   ├── (public)/       # Public landing page (/) with OAuth sign-in
│   │   ├── (onboarding)/   # Onboarding steps 2-3 & terminal first-sync screen
│   │   ├── (app)/          # Signed-in AppShell layout & routes (/today, /contests, /upsolve, ...)
│   │   ├── actions/        # Zod-validated server actions (onboarding, upsolve, trio, reminders, hackathons, activity, account)
│   │   ├── api/            # /api/sync, /api/cf/handle, /api/cron/[job], /api/export, /api/ics/*, /api/palette, /api/unfurl
│   │   ├── auth/           # OAuth server action, /auth/callback, /auth/signout
│   │   ├── globals.css     # Tailwind v4 @theme mapping tokens to utilities
│   │   └── layout.tsx      # Self-hosted Inter & JetBrains Mono fonts
│   ├── components/
│   │   ├── features/       # Feature UI (onboarding, contests, upsolve, today, hackathons, activity, settings)
│   │   ├── providers/      # TanStack Query, Toast, CommandProvider, lazy sync & offline/error state
│   │   ├── shell/          # AppShell, IconRail, TopBar, CommandPalette, SyncStatus, SourceBanner, BottomTabBar
│   │   └── ui/             # Panel, Button, Badge, Input, Popover, Toast, Tooltip, DropdownMenu, Avatar, Skeleton
│   ├── config/
│   │   ├── brand.ts        # Single source of truth for product name & mark
│   │   ├── upsolve.ts      # Upsolve priority scoring constants
│   │   ├── reminders.ts    # Reminder offset, stale-drop, retry & auto-disable constants
│   │   └── activity.ts     # Activity point rules, heatmap levels, freeze & exam-mode constants
│   ├── env/
│   │   ├── schema.ts       # Zod schemas for client & server environment variables
│   │   ├── client.ts       # Browser-safe NEXT_PUBLIC_* env access
│   │   └── server.ts       # server-only Upstash & secret env access
│   ├── lib/
│   │   ├── account/        # Pure user-data export schema, table coverage list & secret redaction helpers
│   │   ├── activity/       # Pure activity points, DST-safe day bounds, levels, streak & heatmap grid
│   │   ├── auth/           # Redirect sanitization & CSRF same-origin check
│   │   ├── contests/       # ContestSource interface + countdown/formatting helpers
│   │   ├── crypto/         # AES-256-GCM AAD-bound channel secret encryption & key rotation
│   │   ├── db/             # Generated Supabase Database types & typed read/write queries
│   │   ├── hackathons/     # Pure deadline chips, fractional indexing, templates & safe Markdown AST
│   │   ├── ics/            # RFC 5545 .ics builder & Google Calendar render URLs
│   │   ├── integrations/   # External API clients (codeforces, github, ctftime, devpost, telegram, discord, resend, webpush)
│   │   ├── net/            # Redis/Memory slot limiter, cache, retry, SSRF fetcher, route rate-limiter
│   │   ├── reminders/      # Pure reminder planning, quiet hours, dispatch & retry logic
│   │   ├── supabase/       # @supabase/ssr browser, server, proxy & server-only admin clients
│   │   ├── sync/           # Resumable CF sync state machine, slice runner & GitHub sync
│   │   ├── trio/           # Deterministic Daily Trio selector & CSES progression
│   │   └── upsolve/        # Pure upsolve selection, priority, reconcile & banner logic
│   ├── styles/
│   │   └── tokens.css      # Design system CSS variables (only file with raw hex values)
│   └── proxy.ts            # Next.js 16 request proxy (session refresh, route guard, CSP)
├── workers/
│   ├── cf-sync.ts          # Scheduled 30-min shared cache, CF & GitHub sync backstop
│   └── reminders.ts        # Scheduled 1-min reminder generator & SKIP LOCKED outbox dispatcher
├── supabase/
│   ├── config.toml         # Local Supabase CLI stack configuration
│   └── migrations/         # SQL migrations with RLS enabled & forced on every table
└── tests/
    ├── fixtures/           # Real API response fixtures (codeforces, github, ctftime, devpost, telegram)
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
