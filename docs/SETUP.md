# Setup Guide (`docs/SETUP.md`)

This document lists every tool, external account, OAuth application, and environment variable required to run **Dev Command Center (Cockpit)** locally and in production.

> [!CAUTION]
> **Disable the Email provider in your hosted Supabase project.**
> Email/password authentication is enabled in `supabase/config.toml` **solely** so automated local/CI integration tests (`tests/integration/rls.profiles.test.ts`) can seed and sign in test users without browser OAuth. In your hosted production Supabase project (**Authentication → Providers → Email**), **turn "Enable Email provider" OFF**. Production sign-in must only allow GitHub and Google OAuth.

---

## 1. Local Prerequisites

1. **Node.js 26 LTS (`26.x`)** — matches `.nvmrc` and `package.json#engines.node` (Vercel's default Node runtime).
2. **pnpm (`12.x`)** — Node 26 does not ship with `corepack`; install globally:
   ```bash
   npm install -g pnpm
   ```
3. **Docker Desktop** — required only for `pnpm db:start`, `pnpm redis:start`, and `pnpm test:integration`.
   - `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` run **without** Docker.

---

## 2. Accounts & Keys to Create

Never paste secrets into chat. Copy `.env.example` to `.env.local` and store keys there for local development, or in Vercel / Supabase dashboards for production.

### 2.1 Supabase Project (Database & Auth)

1. Create a free project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. Go to **Project Settings → API Keys**:
   - Copy the **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - Copy the **Publishable key** (`sb_publishable_...`) → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - Copy the **Secret key** (`sb_secret_...`) → `SUPABASE_SECRET_KEY` (server-only; never expose to client bundles)
3. Go to **Authentication → URL Configuration**:
   - Set **Site URL** to your production domain (e.g. `https://cockpit.yourdomain.com`).
   - Add `https://cockpit.yourdomain.com/auth/callback` and `http://localhost:3000/auth/callback` under **Redirect URLs**.
4. Go to **Authentication → Providers → Email**:
   - **Disable** the Email provider in your hosted project.

### 2.2 GitHub OAuth Apps (Local + Production)

GitHub allows only one callback URL per OAuth App, so create two apps under **GitHub Settings → Developer settings → OAuth Apps → New OAuth App**:

1. **Local GitHub OAuth App:**
   - Homepage URL: `http://localhost:3000`
   - Authorization callback URL: `http://127.0.0.1:54321/auth/v1/callback`
   - Put the Client ID and Client Secret in `.env.local` as `SUPABASE_AUTH_GITHUB_CLIENT_ID` and `SUPABASE_AUTH_GITHUB_SECRET`.
2. **Production GitHub OAuth App:**
   - Homepage URL: `https://<your-vercel-domain>`
   - Authorization callback URL: `https://<your-project-ref>.supabase.co/auth/v1/callback`
   - Paste the Client ID and Client Secret into the hosted **Supabase Dashboard → Authentication → Providers → GitHub**.

### 2.3 Google Cloud OAuth Client

1. In the [Google Cloud Console](https://console.cloud.google.com/), configure the **OAuth consent screen** (External, scopes: `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `openid`).
2. Under **Credentials → Create Credentials → OAuth client ID** (Web application):
   - **Authorized JavaScript origins:**
     - `http://localhost:3000`
     - `https://<your-vercel-domain>`
   - **Authorized redirect URIs:**
     - `http://127.0.0.1:54321/auth/v1/callback`
     - `https://<your-project-ref>.supabase.co/auth/v1/callback`
3. Put the Client ID and Client Secret in `.env.local` (`SUPABASE_AUTH_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_GOOGLE_SECRET`) for local Supabase, and in **Supabase Dashboard → Authentication → Providers → Google** for production.

### 2.4 Upstash Redis (Rate Limiting & Caching)

1. Create a free Redis database at [console.upstash.com](https://console.upstash.com/) in the region closest to your Vercel function region.
2. Copy the REST credentials into Vercel Environment Variables (and `.env.local` if not using local Docker Redis):
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

### 2.5 Vercel Project (Hosting)

1. Import the GitHub repository into [vercel.com](https://vercel.com) on the Hobby plan.
2. Verify **Settings → Build and Deployment → Node.js Version** is set to `26.x`.
3. Add environment variables in **Settings → Environment Variables**:
   - `NEXT_PUBLIC_SITE_URL` (`https://<your-vercel-domain>`)
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
   - `CRON_SECRET` (generate 32+ random characters, e.g. `openssl rand -hex 32`)

### 2.6 Scheduled Background Sync (`pg_cron` preferred, GitHub Actions fallback)

**Preferred (Supabase `pg_cron` + `pg_net`):** Enable `pg_cron` and `pg_net` in your hosted Supabase project (**Database → Extensions**), then schedule the 30-minute Codeforces sync backstop in the SQL Editor (replace `<your-domain>` and `<CRON_SECRET>`):

```sql
select cron.schedule(
  'cockpit-cf-sync-30m',
  '*/30 * * * *',
  $$
  select net.http_get(
    url := 'https://<your-domain>/api/cron/cf-sync',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
  );
  $$
);
```

**Fallback (GitHub Actions):** `.github/workflows/cron.yml` is set to `workflow_dispatch`-only until you deploy and add `APP_URL` and `CRON_SECRET` under **GitHub Repository Settings → Secrets and variables → Actions**. Once deployed, you may add a `schedule` trigger if not using `pg_cron`.

---

## 3. Running Locally

```bash
# 1. Install dependencies
pnpm install

# 2. Copy environment template
cp .env.example .env.local

# 3. (Optional, requires Docker Desktop) Start local Supabase and Redis
pnpm db:start
pnpm redis:start

# 4. Run development server
pnpm dev
```

### Verification Commands

```bash
pnpm typecheck          # TypeScript strict check (no Docker required)
pnpm lint               # ESLint strict check (no Docker required)
pnpm format:check       # Prettier check (no Docker required)
pnpm test               # Unit & component tests (no Docker required)
pnpm build              # Production Next.js build (no Docker required)
pnpm test:e2e           # Phase 0 Playwright E2E + axe suite (no Docker required)
pnpm test:e2e:cf        # Phase 1 & 2 Playwright E2E + axe suites (requires local Supabase + Redis)
pnpm test:integration   # RLS & Redis Lua integration tests (requires Docker)
pnpm db:seed            # Re-seed cses_problems from supabase/seed/cses_problems.json (requires SUPABASE_SECRET_KEY)
CF_SMOKE=1 pnpm test:smoke  # Optional live Codeforces API smoke test (manual flag)
```

---

## 4. Free-Tier Caveats (SPEC Section 6)

1. **Supabase Free Tier Inactivity Pause:** Hosted free-tier Supabase projects are automatically paused after **7 days of inactivity**. Scheduled background jobs (added in later phases) keep the database active, or you can unpause from the Supabase dashboard.
2. **GitHub Actions Scheduled Workflows:** GitHub automatically disables scheduled (`cron`) workflows after **60 days without repository activity**. Prefer Supabase `pg_cron` as the primary scheduler, or push/re-enable workflows periodically.
3. **Vercel Hobby Plan:** Vercel's free Hobby plan is restricted to **personal, non-commercial use** (which matches Cockpit's single-player scope) and limits cron jobs to once per day, so background jobs use Supabase `pg_cron` or GitHub Actions instead of Vercel Cron.
