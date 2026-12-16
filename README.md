# Cockpit — Dev Command Center

A single-player, keyboard-first web workspace for competitive programmers and CS students. Cockpit brings upcoming Codeforces rounds, an auto-built upsolve queue, a spoiler-free Daily Trio, a hackathon tracker with multi-deadline reminders, and a multi-source builder heatmap into one calm Tokyo Night interface.

---

## Screenshots

> Captured with a seeded demo account (`demo-builder`).

### Today — Next action, Daily Trio, top upsolve queue & Up next rail

![Cockpit Today dashboard](docs/screenshots/today.png)

### Upsolve Queue — Keyboard-driven contest backlog (`j`/`k`, `o`, `s`, `d`, `n`)

![Cockpit Upsolve queue](docs/screenshots/upsolve.png)

### Hackathons — Kanban board, link unfurling, multi-deadline chips & Vault

![Cockpit Hackathons board](docs/screenshots/hackathons.png)

### Activity — 53-week builder heatmap, streak freezes & Exam mode

![Cockpit Activity heatmap](docs/screenshots/activity.png)

---

## Key Features

- **Today Cockpit (`/today`):** Next-action hero (contest within 3 hours or top upsolve item), spoiler-free **Daily Trio** (Codeforces Warm-up + Stretch + CSES core progression), top 5 upsolve queue, server-rendered 26-week builder heatmap, Up next rail (contests, hackathon deadlines, streak), and optional **Cockpit density** 3-column layout at `≥ 1536 px`.
- **Contests & Calendar (`/contests`):** Live countdown chips, month/timeline toggle, one-click `.ics` download, Google Calendar links, and a rotatable personal `.ics` subscription feed covering unmuted contests and active hackathon deadlines.
- **Upsolve Queue (`/upsolve`):** Automatically extracts failed and next-unsolved problems from your rated contests, scores priority, supports snooze/dismiss with 5-second undo, private notes, bulk snooze, and full keyboard navigation (`j`/`k`, `o`, `s`, `d`, `n`).
- **Hackathons & Opportunities (`/hackathons`):** Drag-and-drop Kanban board (`Saved → Registered → Building → Submitted`) with fractional-index ordering, DNS-pinned SSRF-safe URL unfurling, multi-deadline reminders, sanitized Markdown notes, Discover feed (CTFtime + optional Devpost), and reusable starter Vault.
- **Builder Heatmap & Streak (`/activity`):** 53-week GitHub + Codeforces + manual activity heatmap (`Combined` and `By source`), DST-safe streak engine, manual streak freezes (2/month by missed day), scheduled exam/vacation ranges, and quick-toggle Exam mode (always-visible banner, auto-ends after 60 days).
- **Command Palette & Shortcuts (`Ctrl/Cmd+K`, `?`):** Sub-100 ms `cmdk` dialog with aliases (`cf`, `upsolve`, `hk`, `ics`, `log`, `exam`, `export`), focused-row verbs, and full keyboard parity.
- **Multi-Channel Reminders (`/settings`):** Telegram bot, Discord webhooks, Resend email, and Web Push (VAPID) with AES-256-GCM encrypted channel configs, `SKIP LOCKED` outbox dispatch, quiet hours, and streak-at-risk nudges.
- **Data Ownership & Privacy:** One-click JSON export (`/api/export`, with channel secrets masked and personal calendar token omitted), rate-limited permanent account deletion across all 18 per-user tables, and Row Level Security (`ENABLE` + `FORCE`) on every Postgres table.
- **Installable PWA:** Minimal web app manifest (`/manifest.webmanifest`) and Tokyo Night icons (`192×192`, `512×512`, maskable, and Apple Touch Icon).

---

## Tech Stack

- **Framework:** Next.js (App Router, React 19, TypeScript strict mode)
- **Styling & UI:** Tailwind CSS v4 (token-only Tokyo Night theme), Radix UI primitives + shadcn/ui, `cmdk`, `@dnd-kit`, `motion`, Lucide icons, self-hosted Inter & JetBrains Mono (`next/font`)
- **Data & Auth:** Supabase Postgres (with `ENABLE` + `FORCE` RLS on every table), Supabase Auth (GitHub & Google OAuth), TanStack Query, Zod
- **Caching & Rate Limiting:** Upstash Redis (sliding-window rate limits, short freshness markers, Telegram link tokens)
- **Testing & Quality:** Vitest (unit + Postgres RLS/cascade integration), Playwright + `@axe-core/playwright` (WCAG 2.2 AA across 6 breakpoints), MSW, bundle budget gate (`< 200 KB` gzipped on `/today`), and warm-cache Lighthouse check

---

## Quick Start

### Prerequisites

- **Node.js 26 LTS (`26.x`)** and **pnpm (`12.x`)**
- **Docker Desktop** (only needed for local Supabase, local Redis, integration tests, and full-stack Playwright tests)

### Local Development

```bash
# 1. Install dependencies
pnpm install

# 2. Copy the environment template and fill in credentials (see docs/SETUP.md)
cp .env.example .env.local

# 3. Start local Supabase (Postgres + Auth) and local Redis
pnpm db:start
pnpm redis:start

# 4. Run the Next.js development server
pnpm dev
```

Open `http://localhost:3000`.

---

## Verification Scripts

```bash
pnpm typecheck            # TypeScript strict check
pnpm lint                 # ESLint (--max-warnings=0)
pnpm format:check         # Prettier check
pnpm test                 # Unit & component tests (Vitest, no Docker)
pnpm build                # Production Next.js build
pnpm check:budget         # Enforces < 200 KB gzipped initial JS on /today
pnpm test:integration     # Real Postgres RLS, cascade & Redis Lua tests (Docker)
pnpm test:e2e             # Mock-backend Playwright E2E + axe suite (no Docker)
pnpm test:e2e:cf          # Full-stack Playwright E2E + 6-breakpoint axe suite (Docker)
pnpm check:lighthouse     # Non-blocking warm-cache Lighthouse check on /today (Docker)
```

---

## Documentation

- **[`docs/SPEC.md`](docs/SPEC.md)** — Full product, data model, UI/UX, and quality specification
- **[`docs/SETUP.md`](docs/SETUP.md)** — Accounts, keys, complete environment variables checklist, `pg_cron` setup, and free-tier caveats
- **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — Repository layout, security boundaries, and RLS model
- **[`docs/DECISIONS.md`](docs/DECISIONS.md)** — Architectural decision log across Phases 0–5
