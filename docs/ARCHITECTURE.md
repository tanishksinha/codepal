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
│   │   ├── (app)/          # Signed-in AppShell layout & routes (/today, /contests, ...)
│   │   ├── auth/           # OAuth server action, /auth/callback, /auth/signout
│   │   ├── globals.css     # Tailwind v4 @theme mapping tokens to utilities
│   │   └── layout.tsx      # Self-hosted Inter & JetBrains Mono fonts
│   ├── components/
│   │   ├── shell/          # AppShell, IconRail, TopBar, BottomTabBar, UserMenu
│   │   └── ui/             # Panel, Button, Tooltip, DropdownMenu, Avatar, Skeleton
│   ├── config/
│   │   └── brand.ts        # Single source of truth for product name & mark
│   ├── env/
│   │   ├── schema.ts       # Zod schemas for client & server environment variables
│   │   ├── client.ts       # Browser-safe NEXT_PUBLIC_* env access
│   │   └── server.ts       # server-only Upstash & secret env access
│   ├── lib/
│   │   ├── auth/           # Redirect sanitization & CSRF same-origin check
│   │   ├── db/             # Generated Supabase Database types
│   │   ├── net/            # Redis/Memory slot limiter, cache, retry, route rate-limiter
│   │   └── supabase/       # @supabase/ssr browser, server, and proxy clients
│   ├── styles/
│   │   └── tokens.css      # Design system CSS variables (only file with raw hex values)
│   └── proxy.ts            # Next.js 16 request proxy (session refresh, route guard, CSP)
├── supabase/
│   ├── config.toml         # Local Supabase CLI stack configuration
│   └── migrations/         # SQL migrations with RLS enabled & forced on every table
└── tests/
    ├── unit/               # Fast pure-logic & component tests (no Docker)
    ├── integration/        # Real Postgres RLS & Redis Lua tests
    └── e2e/                # Playwright end-to-end flows, responsive checks & axe scans
```

## 2. Security & Data Boundaries

- **Row Level Security Everywhere:** Every table in `public` has both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. `tests/integration/rls.coverage.test.ts` queries `pg_class` directly and fails CI if any table is ever created without both flags.
- **Defense-in-Depth Auth Guard:** `src/proxy.ts` intercepts all page requests, refreshes the Supabase session cookie, and redirects unauthenticated visitors away from protected routes. `src/app/(app)/layout.tsx` independently verifies `supabase.auth.getUser()` on the server before rendering the shell.
- **Server-Only Secrets:** `src/env/server.ts` and `src/lib/net/redis.ts` import `server-only` so Upstash credentials can never be bundled into client JavaScript.
- **Token-Only Styling:** `src/app/globals.css` resets `--color-*: initial` to disable Tailwind's built-in color palette, exposing only the semantic tokens defined in `src/styles/tokens.css`. `tests/unit/tokens.test.ts` fails if any component or route contains a raw color literal.
