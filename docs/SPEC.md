# docs/SPEC.md (part 1 of 4): product, scope, integrations

## 1. What this is
Dev Command Center is a single-player web app that replaces the ten browser tabs of a CS student who does competitive programming and hackathons. Each day it answers three questions: which contest is next, what do I still owe from past contests, and which hackathon deadline is closest. Guiding line: "Come for the utility, stay for the speed." Every screen must work from the keyboard, and repeat visits must render in under one second.

Keep the product name in one file, src/config/brand.ts, so it can change.

## 2. V1 scope (build these)
1. Contest radar: upcoming Codeforces contests with live countdowns, a per-contest .ics download, an "Add to Google Calendar" link and a personal calendar feed.
2. Upsolve queue: after each Codeforces contest I took part in, problems I did not solve that are near my rating are queued automatically, and are checked off automatically when I solve them later.
3. Daily Trio: three problems per day (Warm-up, Stretch, CSES) chosen for my rating.
4. Hackathon and opportunity tracker: a personal Kanban board (Saved, Registered, Building, Submitted) with several deadlines per card, a template vault, and a discovery list from CTFtime.
5. Builder heatmap and streak: one graph combining Codeforces, GitHub and manual entries, with streak freezes and an exam mode.
6. Command palette (Ctrl/Cmd+K) and keyboard shortcuts.
7. Reminders on Telegram, Discord, email and web push for contests and deadlines.
8. Onboarding, settings, a data export and account deletion.

## 3. Non-goals for V1 (do not build, do not stub)
- News, articles, tech briefs, AI summaries and X/Twitter embeds. These come later, so leave no empty panels or placeholders for them.
- Social features: public profiles, friends, leaderboards, comments.
- LeetCode, AtCoder and CodeChef integrations. Design for them (section 5) but do not build them.
- Scraping any site that has no API or documented public feed. Unstop and Devfolio entries are added by pasting a link.
- Handle ownership verification. Codeforces data is public and the app is single-player.
- Any paid service. Everything must run on free tiers.

## 4. Routes and repo layout
- Public: / (a single landing page with the sign-in buttons).
- Signed in: /onboarding, /today, /contests, /upsolve, /hackathons, /activity, /settings.
- API route handlers: /api/ics/[token] (calendar feed), /api/sync, /api/cron/[job], /api/telegram/webhook, /api/unfurl (link preview, SSRF-guarded).
- src/components/ui for primitives and src/components/features/<module> for module UI.
- src/lib/<domain> for pure logic, src/lib/integrations/<name> for API clients, src/lib/net for the limiter, cache and retry, src/lib/db for queries.
- workers/ for the entry points that cron triggers; supabase/migrations; tests/ (unit, e2e, fixtures); docs/ (SPEC.md, DECISIONS.md, SETUP.md, ARCHITECTURE.md).

## 5. Integrations: rules, limits, fallbacks
Do not trust field names in this spec. Before writing each client, read the provider's current docs, call the real endpoint once, save the JSON under tests/fixtures, and write the zod schema from that.

### Codeforces (official public API, https://codeforces.com/api/)
- Limit: at most one request per two seconds; beyond that the API answers FAILED with "Call limit exceeded". Serverless functions share IP addresses, so keep one global limiter in Redis (one slot per 2.2 seconds) that every Codeforces call passes through, and queue the overflow.
- Methods: contest.list (gym=false), problemset.problems, user.info, user.status (paged with from and count; after the first sync fetch only submissions newer than the last stored id), user.rating.
- Cache: contest.list 10 minutes, problemset.problems 24 hours, user.info 1 hour; user.status at most once per 5 minutes per user.
- First sync: someone with thousands of submissions must not wait. Run it as a resumable background job that saves progress in sync_state, shows partial data right away and shows a progress line.
- Treat a missing problem rating as "unrated" and fill it in on later syncs; recent contests often have none.
- A verdict of OK means solved. Use the participant type to separate contest rounds from practice and virtual runs. Only real contest participation feeds the upsolve queue (virtual is a setting, off by default).
- Public data only. No API key in V1.

### GitHub (contribution calendar)
- Query the GraphQL contributionsCollection.contributionCalendar for the user's GitHub username with one server-side token (fine-grained, public data only) from the environment. Cache 30 minutes.
- Private contributions show only if the user turns them on in their GitHub profile; say so in settings.

### CTFtime (https://ctftime.org/api/v1/events/ with limit, start and finish)
- Its terms allow data analysis and apps, not running a CTFtime clone. So show only upcoming events inside the personal tracker, cache them 6 hours, link each one back to CTFtime, and never expose the full list on a public page.

### Devpost (no official API)
- Optional adapter behind a feature flag (opportunities.devpost), best effort, one request per 5 seconds, respecting robots.txt. If a clean read is not possible, skip it and rely on Add by link. A failing source must never block other sources; the UI says "source unavailable".

### Unstop and Devfolio
- No integration. "Add by link" fetches the page title, description and image (OpenGraph) through /api/unfurl, and the user fills in the dates.

### Later: CLIST, LeetCode, AtCoder, CodeChef
- Define a ContestSource interface (id, fetchUpcoming) now, with Codeforces as the first implementation, so more sources are an added file, not a refactor.

## 6. Background work
- Lazy sync: opening the app starts a background sync for every source whose last sync is older than its cache time. The UI is never blocked on it.
- Scheduled sync: a backstop job every 30 minutes refreshes shared caches and users active in the last 14 days. Scheduler, in order of preference: Supabase pg_cron calling a route handler secured with CRON_SECRET; then GitHub Actions on a schedule. Vercel's free cron is too coarse to rely on.
- Reminders use an outbox table drained by a dispatcher every minute (pg_cron) or every 5 minutes (GitHub Actions); see section 8.7.
- Every job is idempotent and safe to run twice. Nothing may depend on exact timing.
- docs/SETUP.md must list the free-tier caveats: idle Supabase projects get paused, GitHub disables scheduled workflows after 60 days without repository activity, and Vercel's Hobby plan is for non-commercial use.


# docs/SPEC.md (part 2 of 4): data model, contest radar, upsolve queue, daily trio

## 7. Data model (a starting point: refine it, keep the invariants)
Conventions: uuid primary keys unless stated; created_at and updated_at on every table; all timestamps in UTC; user-facing days are computed in profiles.timezone (default Asia/Kolkata). Row Level Security on every table.

Shared cache tables (any signed-in user can read; only the server writes):
- cf_contests(id int pk, name, type, phase, start_time, duration_seconds)
- cf_problems(contest_id, index, name, rating null, tags text[]; pk contest_id + index)
- cses_problems(task_id int pk, title, category, sort_order), seeded from a hand-checked JSON file
- opportunities(source, external_id, title, url, mode, location, prize_text, starts_at, ends_at, registration_deadline, fetched_at; unique source + external_id)

Per-user tables (limited to user_id = auth.uid()):
- profiles(id = auth.users.id, display_name, timezone, cf_handle, github_username, default_rating, upsolve_window default 300, upsolve_visible_cap default 10, upsolve_history_days default 90, include_virtual default false, show_trio_tags default false, onboarding_done)
- sync_state(user_id, source, last_synced_at, cursor jsonb, status, last_error; pk user_id + source)
- cf_submissions(user_id, submission_id bigint, contest_id, problem_index, verdict, participant_type, submitted_at; pk user_id + submission_id)
- upsolve_items(id, user_id, contest_id, problem_index, status: pending | snoozed | solved | dismissed, attempt_verdict null, priority real, snoozed_until null, solved_at null, notes, created_at; unique user_id + contest_id + problem_index)
- daily_trio(user_id, day, slot: warmup | stretch | cses, problem_ref jsonb, swapped, completed_at; pk user_id + day + slot)
- cses_progress(user_id, task_id, done_at)
- hackathon_cards(id, user_id, opportunity_id null, title, url, status: saved | registered | building | submitted | archived, position (fractional index), mode, location, prize_text, eligibility, team_notes, notes, outcome null)
- card_deadlines(id, card_id, kind: idea | final | event | custom, label, due_at, done)
- card_checklist(id, card_id, text, done, position)
- templates(id, user_id, name, repo_url, stack text[], notes) and card_templates(card_id, template_id)
- activity_events(id, user_id, source: codeforces | github | manual, day, points smallint, kind, ref, meta jsonb; unique user_id + source + ref)
- streak_protections(id, user_id, kind: freeze | exam | vacation, start_day, end_day, note)
- notification_channels(id, user_id, type: telegram | discord | email | webpush, config jsonb, verified_at, enabled, failure_count)
- notification_prefs(user_id pk, contest_minutes_before int[] default {1440,60,10}, deadline_hours_before int[] default {72,24,6}, daily_nudge_time null, streak_nudge_time null, quiet_start null, quiet_end null)
- notification_outbox(id, user_id, channel_id, dedupe_key unique, payload jsonb, send_at, sent_at null, attempts, last_error)
- ics_tokens(user_id pk, token unique, rotated_at)

Secrets inside config jsonb (Discord webhook URLs, push subscriptions, Telegram chat ids) are encrypted in the app with AES-GCM using a key from the environment, and are never returned to the client in full.

## 8. Feature specs

### 8.1 Contest radar
- Source: cf_contests where phase is BEFORE, soonest first. Show name, local start time with a timezone label, duration and a live countdown (tabular digits; tick once a second only while the tab is visible).
- Per contest: open on Codeforces; download .ics (one event with alarms 1 hour and 10 minutes before); "Add to Google Calendar" using the calendar.google.com render link (no OAuth); a "Remind me" toggle that writes outbox rows according to notification_prefs.
- Calendar feed: /api/ics/[token].ics returns upcoming contests the user follows plus the deadlines of their saved hackathon cards. The token is 32 random bytes, can be rotated in settings, and each event has a stable UID so calendar apps update instead of duplicating.
- Today shows a banner when a contest starts within 3 hours.

### 8.2 Upsolve queue (the flagship; spend the most care here)
Selection is a pure function in src/lib/upsolve, unit tested before it is implemented:
1. Input: the user's stored submissions, the problems of finished contests, current rating, settings.
2. Consider finished contests from the last upsolve_history_days in which the user has at least one contest-participant submission (virtual ones only if include_virtual).
3. Candidates are all problems of those contests the user has never solved (no OK verdict, in any mode).
4. Keep a candidate if it is unrated or its rating <= current rating + upsolve_window.
5. attempt_verdict is the user's last verdict on it during the contest, or null if never attempted (skipped).
6. Priority (higher first; constants in one config file): closeness of the problem rating to current rating + 100; plus a bonus if attempted with a wrong answer or time limit verdict (you were close); minus an age penalty with a 21-day half-life.
7. Running it twice must not create duplicates (unique key). A queued problem solved later, at any time and in any mode, is marked solved with solved_at set to the first OK submission time.

Behavior:
- Show at most upsolve_visible_cap items (default 10) with "Show all N". Sort by priority; offer "oldest first". Filter by tag, rating range and contest.
- Row: contest name, problem index and name, rating chip, tags, attempt chip (WA, TLE, skipped), age. Actions: open problem (new tab), mark solved, snooze (1 day, 3 days, 1 week), dismiss, note.
- Keys: j and k move, o or Enter open, s snooze, d dismiss, n note.
- Solved: the strike-through draws left to right in 200 ms, the row dims and collapses, the counter ticks down. Reduced motion means an instant state change.
- Empty state: "Queue clear. Nothing owed. Go build."
- A "synced 3 min ago" label plus a Sync now button; sync also runs on page open when stale.
- Edge cases that need tests: missing problem rating; rating assigned after the contest; user with no contests; combined-division contests; duplicate submission rows; Codeforces down (show stale data and a banner); invalid or changed handle; problem solved in practice before the contest ended; team contests (ignore).

### 8.3 Daily Trio
- One set per user per local day, built by a pure function. r = the user's rating rounded down to 100 (default_rating when unrated); never target a rating below 800.
- Warm-up: an unsolved problem rated r-300 to r-200. Stretch: an unsolved problem rated r+100 to r+200. CSES: the next task not yet done in the curated core order; the user ticks it off by hand because CSES has no API.
- Exclude anything already solved and anything in the upsolve queue. Do not repeat yesterday's tag.
- Deterministic: seeded by a hash of user id, day and slot, so a refresh shows the same set. Swap re-rolls one slot once per day (swapped = true).
- Tags are hidden by default (show_trio_tags) so they do not spoil the problem.
- A Codeforces card completes automatically when the next sync finds an OK submission for it. Completing all three shows "Trio done. Streak safe."



# docs/SPEC.md (part 3 of 4): hackathons, activity, palette, reminders, onboarding

### 8.4 Hackathon and opportunity tracker
Board
- Columns: Saved, Registered, Building, Submitted, plus an Archive drawer (outcome: won, placed, submitted, did not submit, skipped). A list toggle shows the same cards sorted by nearest deadline.
- dnd-kit with full keyboard dragging (space to lift, arrows to move, space to drop) and screen-reader announcements. Order is stored as a fractional index. Updates are optimistic.
- Card face: title, source badge, mode (online, offline, hybrid), location, prize text, a countdown chip for the nearest open deadline, checklist progress (3/5), template badge. Chip states: neutral beyond 7 days, amber under 72 hours, red under 24 hours, grey when past; always with an icon and words, never color alone.

Card drawer (a side sheet; opens on Enter or click)
- Editable fields: title, link, mode, location, prize, eligibility, team notes, notes (plain text with a Markdown preview).
- Deadlines: idea or PPT, final submission, event date, custom; each with a date-time and a done toggle. All of them feed the calendar feed and the reminders.
- Checklist with defaults (Form team, Idea doc or PPT, Repo created, Demo video, Deployed link, Submission filed), editable.
- Template vault attachment.

Adding cards
- Add by link: paste a URL; /api/unfurl returns title, description and image; I confirm and enter the dates. This is the path for Unstop, Devfolio and anything else.
- Discover tab: upcoming CTFtime events with filters (mode, date range, text). Save creates a card. Fields the source does not provide (prize, eligibility) stay blank; never invent them.
- Manual: a blank card.

Template vault
- A list of my GitHub template repos (name, URL, stack tags). On a card, "Use template" opens https://github.com/<owner>/<repo>/generate and a copy button gives: gh repo create <name> --template <owner>/<repo> --private --clone. Accept only github.com URLs.

### 8.5 Builder heatmap and streak
Points per day (constants in one config file, unit tested):
- Codeforces: the first accepted solve of a problem counts once, on the day it happened: 1 point if rated below 1200 or unrated, 2 for 1200 to 1599, 3 for 1600 to 1999, 4 for 2000 and up. Taking part in a rated contest adds 2 points that day.
- GitHub: 1 point per 2 contributions that day, capped at 3.
- Manual log: study, exam prep, project work or reading, 1 to 3 points each, entered by hand (a 10-second form).
- A day is active at 1 point or more. Heatmap levels by day total: 0, 1-2, 3-5, 6-9, 10 or more.

Streak
- Consecutive active days ending today. Today does not break the streak until the day ends in the user's timezone.
- Protection: (a) exam or vacation mode, a date range that is skipped, neither extending nor breaking the streak; (b) freezes: 2 per calendar month, applied by hand to a missed day within 24 hours after that day ends. No automatic freezes in V1.
- Streak and freezes left show in the sidebar. "At risk" shows after 18:00 local when there are no points yet.

UI
- A 53-week grid; a toggle between Combined and By source (one color per source, stacked); click a day to see its events; year switcher. All colors come from tokens, and each level also has a number in the tooltip.
- The first sync backfills all Codeforces history and the last year of GitHub.
- Edge cases that need tests: timezone boundaries around midnight in Asia/Kolkata and in a negative-offset zone; daylight saving shifts; a freeze applied twice; an exam range overlapping a freeze; leap years; events arriving late for past days.

### 8.6 Command palette and shortcuts
- A cmdk dialog on Ctrl/Cmd+K, ready in under 100 ms (prefetch its data when the browser is idle).
- Groups: Navigate (Today, Contests, Upsolve, Hackathons, Activity, Settings); Actions (Sync now, Add hackathon by link, Log activity, Toggle exam mode, Rotate calendar token, Export my data); Search (upsolve items by name or tag, hackathon cards by title, contests by name), run on the client against cached data with fuzzy matching.
- Alias words: cf opens contests, upsolve opens the queue, hk opens hackathons, ics downloads the next contest. Typing a verb such as snooze shows actions for the focused row. Recent items come first.
- Global keys: g then t, c, u, h or a to go to a page; ? opens the shortcut sheet; / focuses page search; j and k move in lists; Esc closes. Shortcuts are off while typing in a field.

### 8.7 Reminders
- Channels: Telegram bot (linked with a deep link, t.me/<bot>?start=<one-time token>; the webhook checks a secret header); Discord webhook (paste the URL, send a test message on save); email (Resend or Supabase SMTP, whichever is free); web push (VAPID keys; iOS needs the app added to the Home Screen).
- Types: contests (default 24 h, 1 h and 10 min before); hackathon deadlines (72 h, 24 h and 6 h before); a daily upsolve nudge at a chosen time, only when the queue is not empty; a streak-at-risk nudge at a chosen time, only when there are no points yet; quiet hours.
- Mechanics: generating reminders writes outbox rows with a dedupe_key such as contest:<id>:<minutes>:<user>:<channel>, so running it twice adds nothing. The dispatcher claims due rows (select for update skip locked), sends, records attempts, and retries up to 5 times with backoff. A contest reminder more than 5 minutes late is dropped, not sent stale. A channel that fails 3 times in a row is disabled and flagged in settings.
- Messages are short, plain and carry a link, for example: "<contest name> starts in 1 h (20:05 IST). Register: <link>".

### 8.8 Onboarding and settings
- Onboarding, 4 steps, under 90 seconds to the first useful screen: 1) sign in with GitHub or Google; 2) enter a Codeforces handle, validated live with user.info, showing avatar and rating (a "no handle yet" path skips the CP modules); 3) confirm timezone and GitHub username (prefilled when signed in with GitHub); 4) pick a notification channel (skippable).
- Then a first-sync screen styled as a terminal log with real progress (for example "fetching submissions 1,200 / 3,480"), which moves to Today as soon as contests and the first batch of data are ready.
- Settings: profile and handles; upsolve window, cap, history depth and virtual toggle; trio tag visibility; timezone; streak protection ranges and freezes; notification channels, times and quiet hours; calendar token; export all data as JSON; delete account and data.



# docs/SPEC.md (part 4 of 4): UI/UX, quality, definition of done

## 9. Look and feel: terminal aesthetic with consumer polish
Principles: dense but calm; one accent; information first; speed you can feel; keyboard first; nothing moves unless the motion carries meaning.

Tokens (CSS variables in src/styles/tokens.css; components use tokens only), starting from Tokyo Night:
- Surfaces: --bg #1a1b26, --surface #1f2335, --surface-2 #24283b, --border #2f334d, --border-strong #3b4261
- Text: --text #c0caf5, --text-muted #7982a9 (lighten it if contrast on --bg is below 4.5:1), --text-faint #565f89 (decorative only)
- Accents: --accent #7aa2f7, --accent-2 #bb9af7, --success #9ece6a, --warning #e0af68, --danger #f7768e, --info #7dcfff, --orange #ff9e64
- Heatmap ramp: --surface-2, then --success at 25%, 45%, 70% and 100% over --surface
- Map Codeforces rank colors onto tokens, and show the rank name as text: newbie grey, pupil green, specialist cyan, expert blue, candidate master purple, master orange, grandmaster red.

Typography: JetBrains Mono for numbers, handles, ratings, tags, times and countdowns; a clean sans (Inter or Geist) for headings, labels and notes. Self-host with next/font. Tabular numerals wherever numbers change. Base 14 px, line height 1.5, scale 12 / 13 / 14 / 16 / 20 / 28.

Shape and space: a 4 px grid; 6 px radius (10 px on cards); 1 px borders instead of shadows; no gradients except the heatmap ramp.

## 10. Layout and navigation (hybrid layout)
- App shell: a 56 px icon rail on the left (tooltips; expands to 200 px on hover or pin) with the ">_" logo, Today, Contests, Upsolve, Hackathons, Activity, and at the bottom the streak count and the settings avatar. Top bar: page title, the "synced 3 min ago" label with a sync button, and a Ctrl+K hint.
- /today at 1280 px and wider: a main column with the next-action hero (a contest starting within 3 hours, otherwise the top upsolve item), the Daily Trio as three cards, the top 5 of the queue with "see all", and a 26-week heatmap. A 360 px right rail called "Up next": the next three contests with countdowns, the nearest three hackathon deadlines, streak state and freezes left.
- At 1536 px and wider, a "Cockpit density" setting shows three columns: Radar (contests, trio) | Queue and heatmap | Up next.
- Under 1280 px the right rail moves below the main column. Under 768 px: one column, a bottom tab bar with 5 items, Ctrl+K becomes a search button, touch targets of at least 44 px.
- Pages: /contests (timeline, month toggle); /upsolve (full table, filters, bulk snooze); /hackathons (board or list, Discover tab, Vault tab); /activity (full-year heatmap, by source, streak history, manual log); /settings.
- Build every page from one Panel component on CSS grid areas so layouts rearrange without rewrites. Each panel owns its loading, empty and error states.

## 11. Interaction and motion
- Countdown chips tick live and change color at thresholds, always with an icon and words.
- Solve check-off: strike-through 200 ms, row collapse 150 ms, counter rolls. With reduced motion: instant.
- Drag and drop: the card lifts slightly, drop targets highlight, the drop settles in 120 ms.
- Skeleton loaders shaped like the final rows. No spinner runs longer than 300 ms without a skeleton.
- Destructive actions (dismiss, delete card) apply at once and show a toast with Undo for 5 seconds.
- Sync: the label pulses once on completion; the first sync is the terminal log.
- Terminal touches, sparingly: a blinking caret in the logo and the palette input, "$" prompts in empty states, a monospaced status line at the bottom of Today ("cf ok | gh ok | next sync 12:30"). No fake typing effects on real data.

## 12. Copy (use as written)
- Upsolve empty: "Queue clear. Nothing owed. Go build."
- Trio complete: "Trio done. Streak safe."
- No contest soon: "No rated rounds this week. Good time to upsolve."
- Source error: "Codeforces isn't answering. Showing data from 14:05. Retrying."
- Onboarding: "Two minutes of setup, then it stays out of your way."

## 13. Accessibility and responsive
WCAG 2.2 AA: contrast, visible focus, keyboard parity for every mouse action, aria-live for toasts and sync status, labels on icon buttons, prefers-reduced-motion and prefers-contrast, no color-only signals. Run axe in Playwright. Check layouts at 390, 768, 1024, 1366, 1440 and 1920 px.

## 14. Performance and security
- Targets: Lighthouse performance 95 or more on /today with a warm cache, LCP under 1.5 s on a mid-range laptop, under 200 KB gzipped JavaScript on /today (fonts excluded), palette ready in 100 ms.
- Server components and streaming; prefetch on nav hover; TanStack Query for the client cache; reserve space to avoid layout shift.
- Beyond AGENTS.md: rate-limit every API route by IP and user (Upstash ratelimit); CSRF-safe mutations; a strict Content-Security-Policy; secure cookies; sanitize rendered Markdown; verify webhook secrets; never log tokens.
- Privacy: store only what the features need; export and delete-all work from settings.

## 15. Definition of done (every phase)
1. pnpm typecheck, lint, test and build all pass.
2. Unit tests cover the phase's pure logic, including every edge case listed in its section.
3. A Playwright flow for the phase's main journey passes against mocked APIs (MSW); one optional smoke test hits the real Codeforces API behind a manual flag.
4. axe reports no serious or critical issues on the phase's pages.
5. The walkthrough has screenshots at 1440, 1024 and 390 px.
6. docs/DECISIONS.md, docs/SETUP.md and .env.example are current.
7. Migrations apply cleanly to an empty database, and a test proves user A cannot read user B's rows.