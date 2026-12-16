-- Phase 5a: Builder heatmap and streak (SPEC 8.5), streak nudge preference (SPEC 8.7),
-- Cockpit density setting (SPEC 10), and search_path hardening for existing RPCs.
-- Conventions (SPEC section 7, DECISIONS D-019 & D-021):
--   - uuid PKs unless stated, created_at/updated_at in UTC
--   - ENABLE + FORCE ROW LEVEL SECURITY on every table
--   - Per-user tables strictly isolated to user_id = auth.uid()
--   - Explicit grant all to service_role on every table
--   - Every SECURITY DEFINER function uses set search_path = ''

-- ---------------------------------------------------------------------------
-- 1. Per-user: activity_events
--    codeforces and github rows are derived server-side and upserted by ref.
--    manual rows are inserted by the signed-in user (1 to 3 points each).
-- ---------------------------------------------------------------------------
create table public.activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('codeforces', 'github', 'manual')),
  day date not null,
  points smallint not null check (points between 1 and 10),
  kind text not null check (char_length(kind) between 1 and 32),
  ref text not null check (char_length(ref) between 1 and 128),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint activity_events_user_source_ref_key unique (user_id, source, ref),
  constraint activity_events_manual_points_check
    check (source <> 'manual' or points between 1 and 3),
  constraint activity_events_manual_kind_check
    check (source <> 'manual' or kind in ('study', 'exam_prep', 'project', 'reading')),
  constraint activity_events_meta_size_check check (pg_column_size(meta) <= 2048)
);

create index activity_events_user_day_idx on public.activity_events (user_id, day);

create trigger activity_events_set_updated_at
before update on public.activity_events
for each row
execute function public.set_updated_at();

alter table public.activity_events enable row level security;
alter table public.activity_events force row level security;

create policy "activity_events_select_own"
on public.activity_events
for select
to authenticated
using ((select auth.uid()) = user_id);

-- Manual rows only. The day may not be later than the latest calendar date
-- anywhere on Earth (UTC+14); the server action applies the user's timezone.
create policy "activity_events_insert_own_manual"
on public.activity_events
for insert
to authenticated
with check (
  (select auth.uid()) = user_id
  and source = 'manual'
  and day <= (timezone('utc', now()) + interval '14 hours')::date
);

create policy "activity_events_delete_own_manual"
on public.activity_events
for delete
to authenticated
using ((select auth.uid()) = user_id and source = 'manual');

revoke all on table public.activity_events from anon, authenticated, public;
grant select, delete on table public.activity_events to authenticated;
grant insert (user_id, source, day, points, kind, ref, meta)
  on table public.activity_events to authenticated;
grant all on table public.activity_events to service_role;

-- ---------------------------------------------------------------------------
-- 2. Per-user: streak_protections (written only by the server)
--    freeze: a single missed day (start_day = end_day).
--    exam / vacation: a skipped date range. An exam range opened from the
--    palette toggle has end_day null and auto-ends 60 days after start_day
--    (applied in src/lib/activity and capped here).
-- ---------------------------------------------------------------------------
create table public.streak_protections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('freeze', 'exam', 'vacation')),
  start_day date not null,
  end_day date null,
  note text null check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint streak_protections_range_check check (end_day is null or end_day >= start_day),
  constraint streak_protections_open_exam_only_check check (end_day is not null or kind = 'exam'),
  constraint streak_protections_freeze_single_day_check
    check (kind <> 'freeze' or end_day = start_day),
  constraint streak_protections_max_length_check
    check (end_day is null or end_day - start_day <= 365)
);

create unique index streak_protections_one_freeze_per_day_idx
  on public.streak_protections (user_id, start_day)
  where kind = 'freeze';

create unique index streak_protections_one_open_exam_idx
  on public.streak_protections (user_id)
  where end_day is null;

create index streak_protections_user_range_idx
  on public.streak_protections (user_id, start_day, end_day);

create trigger streak_protections_set_updated_at
before update on public.streak_protections
for each row
execute function public.set_updated_at();

alter table public.streak_protections enable row level security;
alter table public.streak_protections force row level security;

create policy "streak_protections_select_own"
on public.streak_protections
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.streak_protections from anon, authenticated, public;
grant select on table public.streak_protections to authenticated;
grant all on table public.streak_protections to service_role;

-- ---------------------------------------------------------------------------
-- 3. apply_streak_freeze: serialises per user so the monthly cap cannot be raced.
--    Eligibility (missed day, 24 h window, not already protected) is checked by
--    the pure function in src/lib/activity before this is called.
--    Raises:
--      P0001 'freeze_already_applied'  (same day)
--      P0001 'freeze_month_cap'        (cap reached for the missed day's month)
-- ---------------------------------------------------------------------------
create or replace function public.apply_streak_freeze(
  p_user_id uuid,
  p_day date,
  p_month_cap int default 2
)
returns public.streak_protections
language plpgsql
security definer
set search_path = ''
as $$
declare
  used int;
  inserted public.streak_protections;
begin
  if p_user_id is null or p_day is null then
    raise exception 'freeze_invalid_input';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('streak_freeze:' || p_user_id::text, 0)
  );

  if exists (
    select 1
    from public.streak_protections sp
    where sp.user_id = p_user_id
      and sp.kind = 'freeze'
      and sp.start_day = p_day
  ) then
    raise exception 'freeze_already_applied';
  end if;

  select count(*)::int into used
  from public.streak_protections sp
  where sp.user_id = p_user_id
    and sp.kind = 'freeze'
    and pg_catalog.date_trunc('month', sp.start_day) = pg_catalog.date_trunc('month', p_day);

  if used >= greatest(0, coalesce(p_month_cap, 2)) then
    raise exception 'freeze_month_cap';
  end if;

  insert into public.streak_protections (user_id, kind, start_day, end_day)
  values (p_user_id, 'freeze', p_day, p_day)
  returning * into inserted;

  return inserted;
end;
$$;

revoke all on function public.apply_streak_freeze(uuid, date, int)
  from public, anon, authenticated;
grant execute on function public.apply_streak_freeze(uuid, date, int) to service_role;

-- ---------------------------------------------------------------------------
-- 4. notification_prefs.streak_nudge_time (planned in D-021) + outbox kind
-- ---------------------------------------------------------------------------
alter table public.notification_prefs
  add column streak_nudge_time time null;

alter table public.notification_outbox
  drop constraint if exists notification_outbox_kind_check;

alter table public.notification_outbox
  add constraint notification_outbox_kind_check
  check (kind in ('contest', 'deadline', 'upsolve_nudge', 'streak_nudge', 'test'));

-- ---------------------------------------------------------------------------
-- 5. profiles.cockpit_density (three-column /today at >= 1536 px; SPEC 10)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column cockpit_density boolean not null default false;

grant update (cockpit_density) on table public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Harden existing SECURITY DEFINER RPCs: empty search_path.
--    Both bodies already reference only schema-qualified objects and
--    pg_catalog built-ins, so behaviour is unchanged.
-- ---------------------------------------------------------------------------
alter function public.claim_due_notifications(int, interval) set search_path = '';
alter function public.upsert_pending_outbox_rows(jsonb) set search_path = '';
