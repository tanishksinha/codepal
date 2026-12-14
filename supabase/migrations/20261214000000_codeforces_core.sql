-- Phase 1: Codeforces core tables, profile extensions, and Row Level Security.
-- Conventions (SPEC section 7): uuid PK where applicable, created_at and updated_at in UTC,
-- ENABLE + FORCE ROW LEVEL SECURITY on every table, column-level UPDATE grants for authenticated.

-- ---------------------------------------------------------------------------
-- 1. Extend public.profiles with Phase 1 Codeforces & onboarding columns
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column cf_handle text null
    check (cf_handle is null or cf_handle ~ '^[A-Za-z0-9_.-]{3,24}$'),
  add column cf_rating int null,
  add column cf_max_rating int null,
  add column cf_rank text null check (cf_rank is null or char_length(cf_rank) <= 64),
  add column cf_avatar text null check (cf_avatar is null or char_length(cf_avatar) <= 512),
  add column github_username text null
    check (github_username is null or github_username ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$'),
  add column default_rating int not null default 1200
    check (default_rating between 800 and 3500),
  add column upsolve_window int not null default 300
    check (upsolve_window between 0 and 1500),
  add column upsolve_visible_cap int not null default 10
    check (upsolve_visible_cap between 1 and 100),
  add column upsolve_history_days int not null default 90
    check (upsolve_history_days between 7 and 3650),
  add column include_virtual boolean not null default false,
  add column onboarding_done boolean not null default false,
  add column last_active_at timestamptz null;

-- Keep cf_handle non-updatable by authenticated clients (DECISIONS.md D-011):
-- handle changes must go through the server action that resets submissions and queue items.
grant update (github_username, onboarding_done) on table public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Shared cache: cf_contests (read-only for authenticated, written by server)
-- ---------------------------------------------------------------------------
create table public.cf_contests (
  id int primary key,
  name text not null,
  type text not null,
  phase text not null,
  start_time timestamptz null,
  duration_seconds int not null check (duration_seconds >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index cf_contests_phase_start_idx on public.cf_contests (phase, start_time);

create trigger cf_contests_set_updated_at
before update on public.cf_contests
for each row
execute function public.set_updated_at();

alter table public.cf_contests enable row level security;
alter table public.cf_contests force row level security;

create policy "cf_contests_select_authenticated"
on public.cf_contests
for select
to authenticated
using (true);

revoke all on table public.cf_contests from anon, authenticated, public;
grant select on table public.cf_contests to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Shared cache: cf_problems (read-only for authenticated, written by server)
-- ---------------------------------------------------------------------------
create table public.cf_problems (
  contest_id int not null,
  index text not null check (char_length(index) between 1 and 10),
  name text not null,
  rating int null,
  tags text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (contest_id, index)
);

create index cf_problems_rating_idx on public.cf_problems (rating);

create trigger cf_problems_set_updated_at
before update on public.cf_problems
for each row
execute function public.set_updated_at();

alter table public.cf_problems enable row level security;
alter table public.cf_problems force row level security;

create policy "cf_problems_select_authenticated"
on public.cf_problems
for select
to authenticated
using (true);

revoke all on table public.cf_problems from anon, authenticated, public;
grant select on table public.cf_problems to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Per-user: cf_submissions (select own; written only by server)
-- ---------------------------------------------------------------------------
create table public.cf_submissions (
  user_id uuid not null references auth.users (id) on delete cascade,
  submission_id bigint not null,
  contest_id int null,
  problem_index text not null check (char_length(problem_index) between 1 and 10),
  problem_name text not null default '',
  verdict text null,
  participant_type text not null,
  is_team boolean not null default false,
  submitted_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, submission_id)
);

create index cf_submissions_user_contest_idx
  on public.cf_submissions (user_id, contest_id, problem_index);
create index cf_submissions_user_submitted_idx
  on public.cf_submissions (user_id, submitted_at desc);

create trigger cf_submissions_set_updated_at
before update on public.cf_submissions
for each row
execute function public.set_updated_at();

alter table public.cf_submissions enable row level security;
alter table public.cf_submissions force row level security;

create policy "cf_submissions_select_own"
on public.cf_submissions
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.cf_submissions from anon, authenticated, public;
grant select on table public.cf_submissions to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Per-user: sync_state (select own; written only by server)
-- ---------------------------------------------------------------------------
create table public.sync_state (
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (char_length(source) between 1 and 32),
  last_synced_at timestamptz null,
  last_success_at timestamptz null,
  cursor jsonb not null default '{}'::jsonb,
  status text not null default 'idle' check (status in ('idle', 'running', 'error')),
  last_error text null check (last_error is null or char_length(last_error) <= 256),
  lease_until timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, source)
);

create trigger sync_state_set_updated_at
before update on public.sync_state
for each row
execute function public.set_updated_at();

alter table public.sync_state enable row level security;
alter table public.sync_state force row level security;

create policy "sync_state_select_own"
on public.sync_state
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.sync_state from anon, authenticated, public;
grant select on table public.sync_state to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Per-user: upsolve_items (select own; limited column update own)
-- ---------------------------------------------------------------------------
create table public.upsolve_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  contest_id int not null,
  problem_index text not null check (char_length(problem_index) between 1 and 10),
  status text not null default 'pending'
    check (status in ('pending', 'snoozed', 'solved', 'dismissed')),
  attempt_verdict text null,
  priority real not null default 0,
  snoozed_until timestamptz null,
  solved_at timestamptz null,
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, contest_id, problem_index)
);

create index upsolve_items_user_status_priority_idx
  on public.upsolve_items (user_id, status, priority desc);

create trigger upsolve_items_set_updated_at
before update on public.upsolve_items
for each row
execute function public.set_updated_at();

alter table public.upsolve_items enable row level security;
alter table public.upsolve_items force row level security;

create policy "upsolve_items_select_own"
on public.upsolve_items
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "upsolve_items_update_own"
on public.upsolve_items
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

revoke all on table public.upsolve_items from anon, authenticated, public;
grant select on table public.upsolve_items to authenticated;
grant update (status, snoozed_until, solved_at, notes) on table public.upsolve_items to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Per-user: ics_tokens (select own; created/rotated by server)
-- ---------------------------------------------------------------------------
create table public.ics_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token text not null unique check (char_length(token) between 32 and 128),
  rotated_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger ics_tokens_set_updated_at
before update on public.ics_tokens
for each row
execute function public.set_updated_at();

alter table public.ics_tokens enable row level security;
alter table public.ics_tokens force row level security;

create policy "ics_tokens_select_own"
on public.ics_tokens
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.ics_tokens from anon, authenticated, public;
grant select on table public.ics_tokens to authenticated;
