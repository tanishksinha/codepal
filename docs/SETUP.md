# Setup Guide (`docs/SETUP.md`)

This document lists every tool, external account, OAuth application, encryption key, and environment variable required to run **Dev Command Center (Cockpit)** locally and in production.

> [!CAUTION]
> **Disable the Email provider in your hosted Supabase project.**
> Email/password authentication is enabled in `supabase/config.toml` **solely** so automated local/CI integration tests (`tests/integration/rls.*.test.ts`) can seed and sign in test users without browser OAuth. In your hosted production Supabase project (**Authentication → Providers → Email**), **turn "Enable Email provider" OFF**. Production sign-in must only allow GitHub and Google OAuth.

---

## 1. Local Prerequisites

1. **Node.js 26 LTS (`26.x`)** — matches `.nvmrc` and `package.json#engines.node` (Vercel's default Node runtime).
2. **pnpm (`12.x`)** — Node 26 does not ship with `corepack`; install globally:
   ```bash
   npm install -g pnpm
   ```
3. **Docker Desktop** — required only for `pnpm db:start`, `pnpm redis:start`, `pnpm test:integration`, and `pnpm test:e2e:cf`.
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

### 2.5 Notification Encryption Key (Required for Any Reminder Channel)

Channel secrets (`notification_channels.config`: Discord webhook URLs, Telegram chat IDs, Web Push subscriptions, and email addresses) are encrypted in the app with **AES-256-GCM** using `NOTIFICATIONS_ENCRYPTION_KEY` (bound via AAD to `user_id:type`).

1. Generate a random 32-byte base64 key:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   (or `openssl rand -base64 32`).
2. Store it in `.env.local` and Vercel Environment Variables as `NOTIFICATIONS_ENCRYPTION_KEY`.

> [!WARNING]
> **Encryption key lifecycle & rotation rules:**
>
> - **Never commit** `NOTIFICATIONS_ENCRYPTION_KEY` to git or paste it into chat.
> - **Back it up in a password manager.** Losing the key makes every existing encrypted row in `notification_channels` permanently unreadable — you will have to remove and re-link all channels.
> - **Zero-downtime rotation:** move the old key to `NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS` and set `NOTIFICATIONS_ENCRYPTION_KEY` to the freshly generated key. Existing rows decrypt seamlessly via their key ID (`kid`), while new or re-linked channels encrypt under the new key. Once all channels have been re-linked, remove `NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS`.

### 2.6 Reminder Channels (Phase 3)

Configure any subset of the four channels you want active in `/settings`. Channels whose server keys are unset show `"Not set up on this server"`.

#### Telegram Bot

1. Open [@BotFather](https://t.me/BotFather) in Telegram and run `/newbot`.
2. Copy the bot token → `TELEGRAM_BOT_TOKEN` and the bot username (without `@`) → `TELEGRAM_BOT_USERNAME`.
3. Generate a webhook secret (`[A-Za-z0-9_-]`, 16–256 chars):
   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```
   Store it as `TELEGRAM_WEBHOOK_SECRET`.
4. After deploying (so `https://<your-domain>/api/telegram/webhook` is live), register the webhook once:
   ```bash
   NEXT_PUBLIC_SITE_URL=https://<your-domain> \
   TELEGRAM_BOT_TOKEN=<token> \
   TELEGRAM_WEBHOOK_SECRET=<secret> \
   pnpm telegram:webhook
   ```
5. In Cockpit `/settings`, click **Link Telegram** and press **Start** in Telegram.

#### Discord Webhook

- No extra server env vars are required beyond `NOTIFICATIONS_ENCRYPTION_KEY`.
- In Discord: **Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL**.
- Paste the URL in `/settings` (only `https://discord.com/api/webhooks/...` and `https://discordapp.com/api/webhooks/...` URLs are accepted); Cockpit immediately sends a verification test message.

#### Email (Resend)

1. Create a free account at [resend.com](https://resend.com) (free tier: **100 emails/day, 3,000/month**).
2. Create an API key (Sending access) → `RESEND_API_KEY`.
3. Set `EMAIL_FROM`:
   - **Quick start (no custom domain):** `Cockpit <onboarding@resend.dev>` — note that Resend's sandbox sender can **only deliver to the email address that owns your Resend account**.
   - **Custom domain:** verify your domain in Resend and set `EMAIL_FROM=Cockpit <reminders@yourdomain.com>`.
4. In V1, Cockpit sends email reminders **only to your signed-in account's email address**. If you signed in with GitHub using a private `@users.noreply.github.com` email, `/settings` flags email as unavailable and recommends Telegram, Discord, or browser push.

#### Web Push (VAPID)

1. Generate a VAPID keypair:
   ```bash
   pnpm vapid:generate
   ```
2. Add the printed values to `.env.local` and Vercel:
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY`
   - `VAPID_SUBJECT` (e.g. `mailto:you@example.com` or `https://<your-domain>`)
3. Click **Enable on this device** in `/settings`.
   - **iOS Safari note:** Apple requires installing the web app first (**Share → Add to Home Screen**), opening Cockpit from the Home Screen icon, and then tapping **Enable on this device**.

### 2.7 GitHub Contribution Calendar Token (Phase 5)

1. Go to GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Choose **Public repositories** (read-only) and leave all extra permissions at **No access** (the GraphQL `contributionsCollection.contributionCalendar` query reads public contribution counts only).
3. Add `GITHUB_TOKEN` to `.env.local` and Vercel Environment Variables.
4. To include private-repo contribution counts, enable **Include private contributions on my profile** in your GitHub profile settings.

### 2.8 Vercel Project & Environment Variables Checklist

1. Import the GitHub repository into [vercel.com](https://vercel.com) on the Hobby plan (already provisioned for this repository as Vercel project `codepal-zikj`).
2. Verify **Settings → Build and Deployment → Node.js Version** is set to `26.x`.
3. Configure environment variables in **Settings → Environment Variables** using the complete checklist below (keep `.env.local` in sync for local dev; never commit `.env` files):

| Variable                                | Required?                  | Scope           | Phase | Where to get it / notes                                                                                                         |
| --------------------------------------- | -------------------------- | --------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                  | Required                   | Public + Server | 0     | Production origin without trailing slash (e.g. `https://<your-vercel-domain>`), `http://localhost:3000` locally                 |
| `NEXT_PUBLIC_SUPABASE_URL`              | Required                   | Public + Server | 0     | Supabase Dashboard → Project Settings → API Keys → Project URL                                                                  |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`  | Required                   | Public + Server | 0     | Supabase Dashboard → API Keys → Publishable key (`sb_publishable_...`)                                                          |
| `SUPABASE_SECRET_KEY`                   | Required                   | Server-only     | 1     | Supabase Dashboard → API Keys → Secret key (`sb_secret_...`); never expose to browser                                           |
| `UPSTASH_REDIS_REST_URL`                | Required                   | Server-only     | 0     | Upstash Console → Redis DB → REST URL (or `http://127.0.0.1:8079` with local Docker)                                            |
| `UPSTASH_REDIS_REST_TOKEN`              | Required                   | Server-only     | 0     | Upstash Console → Redis DB → REST Token                                                                                         |
| `CRON_SECRET`                           | Required                   | Server-only     | 1     | Generate 32+ random chars (`openssl rand -hex 32`); store the same value in Supabase Vault (`cockpit_cron_secret`)              |
| `NOTIFICATIONS_ENCRYPTION_KEY`          | Required for reminders     | Server-only     | 3     | 32-byte base64 AES-256-GCM key (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) — back up safely |
| `NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS` | Optional (rotation)        | Server-only     | 3     | Previous 32-byte base64 key during zero-downtime key rotation (see §2.5)                                                        |
| `TELEGRAM_BOT_TOKEN`                    | Optional (Telegram)        | Server-only     | 3     | `@BotFather` `/newbot` token                                                                                                    |
| `TELEGRAM_BOT_USERNAME`                 | Optional (Telegram)        | Server-only     | 3     | Bot handle without `@` (used to build deep-link `t.me/<bot>?start=...`)                                                         |
| `TELEGRAM_WEBHOOK_SECRET`               | Optional (Telegram)        | Server-only     | 3     | Random 16–256 char secret (`[A-Za-z0-9_-]`), registered via `pnpm telegram:webhook`                                             |
| `RESEND_API_KEY`                        | Optional (Email)           | Server-only     | 3     | Resend Dashboard → API Keys (Sending access)                                                                                    |
| `EMAIL_FROM`                            | Optional (Email)           | Server-only     | 3     | Sender header (e.g. `Cockpit <onboarding@resend.dev>` or verified domain)                                                       |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`          | Optional (Web Push)        | Public + Server | 3     | Generated via `pnpm vapid:generate`                                                                                             |
| `VAPID_PRIVATE_KEY`                     | Optional (Web Push)        | Server-only     | 3     | Generated via `pnpm vapid:generate`                                                                                             |
| `VAPID_SUBJECT`                         | Optional (Web Push)        | Server-only     | 3     | `mailto:you@example.com` or `https://<your-domain>`                                                                             |
| `FEATURE_OPPORTUNITIES_DEVPOST`         | Optional (default `false`) | Server-only     | 4     | Set to `true` to enable optional Devpost discovery sync                                                                         |
| `GITHUB_TOKEN`                          | Optional (GitHub heatmap)  | Server-only     | 5     | GitHub Fine-grained PAT (Public repositories read-only; no extra scopes) — see §2.7                                             |
| `SUPABASE_AUTH_GITHUB_CLIENT_ID`        | Local Supabase only        | Local CLI       | 0     | Local GitHub OAuth App Client ID (hosted projects configure in Supabase Dashboard)                                              |
| `SUPABASE_AUTH_GITHUB_SECRET`           | Local Supabase only        | Local CLI       | 0     | Local GitHub OAuth App Client Secret                                                                                            |
| `SUPABASE_AUTH_GOOGLE_CLIENT_ID`        | Local Supabase only        | Local CLI       | 0     | Google Cloud OAuth Client ID (hosted projects configure in Supabase Dashboard)                                                  |
| `SUPABASE_AUTH_GOOGLE_SECRET`           | Local Supabase only        | Local CLI       | 0     | Google Cloud OAuth Client Secret                                                                                                |

> [!NOTE]
> Local/test fixture override variables (`CODEFORCES_API_BASE`, `TELEGRAM_API_BASE`, `DISCORD_WEBHOOK_ALLOW_ORIGIN`, `RESEND_API_BASE`, `WEBPUSH_ALLOW_LOCAL_ENDPOINT`, `CTFTIME_API_BASE`, `DEVPOST_API_BASE`, `UNFURL_ALLOW_ORIGIN`, `GITHUB_API_BASE`) must **never** be set on Vercel — `parseServerEnv` explicitly rejects production overrides at startup.

| Variable                                | Required?                  | Scope           | Phase | Where to get it / notes                                                                                                         |
| --------------------------------------- | -------------------------- | --------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                  | Required                   | Public + Server | 0     | Production origin without trailing slash (e.g. `https://<your-vercel-domain>`), `http://localhost:3000` locally                 |
| `NEXT_PUBLIC_SUPABASE_URL`              | Required                   | Public + Server | 0     | Supabase Dashboard → Project Settings → API Keys → Project URL                                                                  |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`  | Required                   | Public + Server | 0     | Supabase Dashboard → API Keys → Publishable key (`sb_publishable_...`)                                                          |
| `SUPABASE_SECRET_KEY`                   | Required                   | Server-only     | 1     | Supabase Dashboard → API Keys → Secret key (`sb_secret_...`); never expose to browser                                           |
| `UPSTASH_REDIS_REST_URL`                | Required                   | Server-only     | 0     | Upstash Console → Redis DB → REST URL (or `http://127.0.0.1:8079` with local Docker)                                            |
| `UPSTASH_REDIS_REST_TOKEN`              | Required                   | Server-only     | 0     | Upstash Console → Redis DB → REST Token                                                                                         |
| `CRON_SECRET`                           | Required                   | Server-only     | 1     | Generate 32+ random chars (`openssl rand -hex 32`); store the same value in Supabase Vault (`cockpit_cron_secret`)              |
| `NOTIFICATIONS_ENCRYPTION_KEY`          | Required for reminders     | Server-only     | 3     | 32-byte base64 AES-256-GCM key (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) — back up safely |
| `NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS` | Optional (rotation)        | Server-only     | 3     | Previous 32-byte base64 key during zero-downtime key rotation (see §2.5)                                                        |
| `TELEGRAM_BOT_TOKEN`                    | Optional (Telegram)        | Server-only     | 3     | `@BotFather` `/newbot` token                                                                                                    |
| `TELEGRAM_BOT_USERNAME`                 | Optional (Telegram)        | Server-only     | 3     | Bot handle without `@` (used to build deep-link `t.me/<bot>?start=...`)                                                         |
| `TELEGRAM_WEBHOOK_SECRET`               | Optional (Telegram)        | Server-only     | 3     | Random 16–256 char secret (`[A-Za-z0-9_-]`), registered via `pnpm telegram:webhook`                                             |
| `RESEND_API_KEY`                        | Optional (Email)           | Server-only     | 3     | Resend Dashboard → API Keys (Sending access)                                                                                    |
| `EMAIL_FROM`                            | Optional (Email)           | Server-only     | 3     | Sender header (e.g. `Cockpit <onboarding@resend.dev>` or verified domain)                                                       |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`          | Optional (Web Push)        | Public + Server | 3     | Generated via `pnpm vapid:generate`                                                                                             |
| `VAPID_PRIVATE_KEY`                     | Optional (Web Push)        | Server-only     | 3     | Generated via `pnpm vapid:generate`                                                                                             |
| `VAPID_SUBJECT`                         | Optional (Web Push)        | Server-only     | 3     | `mailto:you@example.com` or `https://<your-domain>`                                                                             |
| `FEATURE_OPPORTUNITIES_DEVPOST`         | Optional (default `false`) | Server-only     | 4     | Set to `true` to enable optional Devpost discovery sync                                                                         |
| `GITHUB_TOKEN`                          | Optional (GitHub heatmap)  | Server-only     | 5     | GitHub Fine-grained PAT (Public repositories read-only; no extra scopes) — see §2.7                                             |
| `SUPABASE_AUTH_GITHUB_CLIENT_ID`        | Local Supabase only        | Local CLI       | 0     | Local GitHub OAuth App Client ID (hosted projects configure in Supabase Dashboard)                                              |
| `SUPABASE_AUTH_GITHUB_SECRET`           | Local Supabase only        | Local CLI       | 0     | Local GitHub OAuth App Client Secret                                                                                            |
| `SUPABASE_AUTH_GOOGLE_CLIENT_ID`        | Local Supabase only        | Local CLI       | 0     | Google Cloud OAuth Client ID (hosted projects configure in Supabase Dashboard)                                                  |
| `SUPABASE_AUTH_GOOGLE_SECRET`           | Local Supabase only        | Local CLI       | 0     | Google Cloud OAuth Client Secret                                                                                                |

> [!NOTE]
> Local/test fixture override variables (`CODEFORCES_API_BASE`, `TELEGRAM_API_BASE`, `DISCORD_WEBHOOK_ALLOW_ORIGIN`, `RESEND_API_BASE`, `WEBPUSH_ALLOW_LOCAL_ENDPOINT`, `CTFTIME_API_BASE`, `DEVPOST_API_BASE`, `UNFURL_ALLOW_ORIGIN`, `GITHUB_API_BASE`) must **never** be set on Vercel — `parseServerEnv` explicitly rejects production overrides at startup.

### 2.9 Scheduled Jobs (`pg_cron` preferred, GitHub Actions fallback)

#### Preferred: Supabase `pg_cron` + `pg_net` + Supabase Vault

1. Enable **pg_cron**, **pg_net**, and **supabase_vault** in your hosted Supabase project (**Database → Extensions**).
2. Store your `CRON_SECRET` and production app URL inside **Supabase Vault** (never paste secrets inline inside `cron.schedule` SQL!):
   ```sql
   select vault.create_secret('<CRON_SECRET>', 'cockpit_cron_secret');
   select vault.create_secret('https://<your-domain>', 'cockpit_app_url');
   ```
3. Schedule the **1-minute reminders dispatcher** and **30-minute Codeforces sync backstop** in the SQL Editor (`timeout_milliseconds := 55000` matches the route's `maxDuration = 60` and 45 s dispatcher budget):
   ```sql
   -- Reminders generator + outbox dispatcher (every minute)
   select cron.schedule(
     'cockpit-reminders-1m',
     '* * * * *',
     $$
     select net.http_get(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'cockpit_app_url') || '/api/cron/reminders',
       headers := jsonb_build_object(
         'Authorization',
         'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cockpit_cron_secret')
       ),
       timeout_milliseconds := 55000
     );
     $$
   );

   -- Codeforces shared cache & active-user sync backstop (every 30 minutes)
   select cron.schedule(
     'cockpit-cf-sync-30m',
     '*/30 * * * *',
     $$
     select net.http_get(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'cockpit_app_url') || '/api/cron/cf-sync',
       headers := jsonb_build_object(
         'Authorization',
         'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cockpit_cron_secret')
       ),
       timeout_milliseconds := 55000
     );
     $$
   );
   ```

#### Fallback: GitHub Actions (`.github/workflows/cron.yml`)

If you cannot use `pg_cron`:

1. Add repository **Secrets** (`Settings → Secrets and variables → Actions → Secrets`):
   - `APP_URL`: `https://<your-domain>`
   - `CRON_SECRET`: same secret configured on Vercel
2. Add repository **Variable** (`Settings → Secrets and variables → Actions → Variables`):
   - `CRON_FALLBACK` = `true`
3. When `CRON_FALLBACK` is unset or `false`, scheduled jobs skip at job level (**no runner starts and zero Actions minutes are consumed**), avoiding double-scheduling alongside `pg_cron`. You can always run either job manually via **Actions → Scheduled Jobs Fallback → Run workflow**.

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
pnpm check:budget       # Fail if /today initial JS exceeds 200 KB gzipped
pnpm check:lighthouse   # Non-blocking warm-cache Lighthouse check on /today (requires local Supabase + Redis)
pnpm test:e2e           # Phase 0 Playwright E2E + axe suite (no Docker required)
pnpm test:e2e:cf        # Phase 1–5 Playwright E2E + 6-breakpoint axe suites (requires local Supabase + Redis)
pnpm test:integration   # RLS, cascade delete, SKIP LOCKED & Redis Lua tests (requires Docker)
pnpm db:seed            # Re-seed cses_problems from supabase/seed/cses_problems.json
pnpm vapid:generate     # Generate Web Push VAPID keypair
pnpm telegram:webhook   # Register Telegram bot webhook with secret header
CF_SMOKE=1 pnpm test:smoke  # Optional live Codeforces API smoke test (manual flag)
```

---

## 4. Free-Tier Caveats (SPEC Section 6)

| Service                | Free-Tier Limit / Caveat                                                                                                                      | Mitigation                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Supabase Free**      | Paused automatically after **7 days of database inactivity**                                                                                  | `pg_cron` 1-minute/30-minute jobs keep the DB active; otherwise unpause in dashboard             |
| **GitHub Actions**     | Disables `schedule` workflows after **60 days without repository activity**; private repos capped at **2,000 min/month**                      | Use Supabase `pg_cron` as primary; leave `CRON_FALLBACK` unset so zero Actions minutes are spent |
| **Vercel Hobby**       | **Personal, non-commercial use** only; Vercel Cron limited to 1/day; Function `maxDuration` up to **300 s** (Fluid Compute) / **60 s** legacy | Route sets `maxDuration = 60` with a 45 s dispatcher budget; scheduled via `pg_cron`             |
| **Resend Free**        | **100 emails/day**, **3,000/month**; `onboarding@resend.dev` sends only to the Resend account owner                                           | Single-player usage stays far below limits; verify a custom domain if needed                     |
| **Upstash Redis Free** | 500k commands/month                                                                                                                           | Only rate limits, short freshness markers, and 10-minute Telegram link tokens live in Redis      |
