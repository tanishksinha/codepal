-- Phase 3: Reminders schema, Row Level Security, column-level secret isolation,
-- atomic outbox upsert, and SKIP LOCKED claiming RPC.
-- Conventions (SPEC section 7, DECISIONS D-019):
--   - uuid PKs unless stated, created_at/updated_at in UTC
--   - ENABLE + FORCE ROW LEVEL SECURITY on every table
--   - Explicit column-level SELECT excluding config on notification_channels
--   - Explicit grant all to service_role on every table

-- ---------------------------------------------------------------------------
-- 1. Helper constraint function for contest_minutes_before (up to 7 days)
-- ---------------------------------------------------------------------------
create or replace function public.valid_contest_offsets(offsets int[])
returns boolean
language sql
immutable
strict
set search_path = ''
as $$
  select
    coalesce(array_length(offsets, 1), 0) <= 10
    and not exists (
      select 1
      from unnest(offsets) as m
      where m < 1 or m > 10080
    );
$$;

revoke all on function public.valid_contest_offsets(int[]) from public;
grant execute on function public.valid_contest_offsets(int[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Per-user: notification_channels (config ciphertext hidden from clients)
-- ---------------------------------------------------------------------------
create table public.notification_channels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('telegram', 'discord', 'email', 'webpush')),
  config jsonb not null,
  hint text not null default '' check (char_length(hint) <= 120),
  verified_at timestamptz null,
  enabled boolean not null default true,
  failure_count int not null default 0 check (failure_count >= 0),
  disabled_reason text null check (disabled_reason is null or char_length(disabled_reason) <= 256),
  last_success_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index notification_channels_user_enabled_idx
  on public.notification_channels (user_id, enabled);

create trigger notification_channels_set_updated_at
before update on public.notification_channels
for each row
execute function public.set_updated_at();

alter table public.notification_channels enable row level security;
alter table public.notification_channels force row level security;

create policy "notification_channels_select_own"
on public.notification_channels
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.notification_channels from anon, authenticated, public;
-- Explicitly exclude `config` (AES-GCM ciphertext envelope) from client SELECT privileges.
grant select (
  id,
  user_id,
  type,
  hint,
  verified_at,
  enabled,
  failure_count,
  disabled_reason,
  last_success_at,
  created_at,
  updated_at
) on table public.notification_channels to authenticated;
grant all on table public.notification_channels to service_role;

-- ---------------------------------------------------------------------------
-- 3. Per-user: notification_prefs
-- (deadline_hours_before arrives in Phase 4; streak_nudge_time in Phase 5)
-- ---------------------------------------------------------------------------
create table public.notification_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  contest_reminders_enabled boolean not null default true,
  contest_minutes_before int[] not null default '{1440,60,10}'
    check (public.valid_contest_offsets(contest_minutes_before)),
  daily_nudge_time time null,
  quiet_start time null,
  quiet_end time null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check ((quiet_start is null) = (quiet_end is null))
);

create trigger notification_prefs_set_updated_at
before update on public.notification_prefs
for each row
execute function public.set_updated_at();

alter table public.notification_prefs enable row level security;
alter table public.notification_prefs force row level security;

create policy "notification_prefs_select_own"
on public.notification_prefs
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.notification_prefs from anon, authenticated, public;
grant select on table public.notification_prefs to authenticated;
grant all on table public.notification_prefs to service_role;

-- ---------------------------------------------------------------------------
-- 4. Per-user: notification_outbox
-- ---------------------------------------------------------------------------
create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  channel_id uuid not null references public.notification_channels (id) on delete cascade,
  dedupe_key text not null unique check (char_length(dedupe_key) between 1 and 256),
  kind text not null check (kind in ('contest', 'upsolve_nudge', 'test')),
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'dropped', 'failed')),
  payload jsonb not null,
  send_at timestamptz not null,
  next_attempt_at timestamptz null,
  locked_until timestamptz null,
  sent_at timestamptz null,
  attempts int not null default 0 check (attempts >= 0),
  last_error text null check (last_error is null or char_length(last_error) <= 512),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index notification_outbox_due_idx
  on public.notification_outbox (status, coalesce(next_attempt_at, send_at))
  where status = 'pending';

create index notification_outbox_user_status_idx
  on public.notification_outbox (user_id, status, send_at);

create index notification_outbox_channel_status_idx
  on public.notification_outbox (channel_id, status);

create trigger notification_outbox_set_updated_at
before update on public.notification_outbox
for each row
execute function public.set_updated_at();

alter table public.notification_outbox enable row level security;
alter table public.notification_outbox force row level security;

create policy "notification_outbox_select_own"
on public.notification_outbox
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.notification_outbox from anon, authenticated, public;
grant select on table public.notification_outbox to authenticated;
grant all on table public.notification_outbox to service_role;

-- ---------------------------------------------------------------------------
-- 5. Per-user: contest_reminders (per-contest Remind me toggle / mute)
-- ---------------------------------------------------------------------------
create table public.contest_reminders (
  user_id uuid not null references auth.users (id) on delete cascade,
  contest_id int not null,
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, contest_id)
);

create trigger contest_reminders_set_updated_at
before update on public.contest_reminders
for each row
execute function public.set_updated_at();

alter table public.contest_reminders enable row level security;
alter table public.contest_reminders force row level security;

create policy "contest_reminders_select_own"
on public.contest_reminders
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.contest_reminders from anon, authenticated, public;
grant select on table public.contest_reminders to authenticated;
grant all on table public.contest_reminders to service_role;

-- ---------------------------------------------------------------------------
-- 6. Server-only RPCs: claim_due_notifications & upsert_pending_outbox_rows
-- ---------------------------------------------------------------------------
create or replace function public.claim_due_notifications(
  p_limit int default 50,
  p_lease interval default interval '2 minutes'
)
returns setof public.notification_outbox
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.notification_outbox o
  set locked_until = timezone('utc', now()) + coalesce(p_lease, interval '2 minutes')
  where o.id in (
    select sub.id
    from public.notification_outbox sub
    where sub.status = 'pending'
      and coalesce(sub.next_attempt_at, sub.send_at) <= timezone('utc', now())
      and (sub.locked_until is null or sub.locked_until < timezone('utc', now()))
    order by coalesce(sub.next_attempt_at, sub.send_at) asc, sub.created_at asc
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 50), 200))
  )
  returning o.*;
$$;

revoke all on function public.claim_due_notifications(int, interval)
  from public, anon, authenticated;
grant execute on function public.claim_due_notifications(int, interval)
  to service_role;

create or replace function public.upsert_pending_outbox_rows(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  affected int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  insert into public.notification_outbox (
    user_id,
    channel_id,
    dedupe_key,
    kind,
    payload,
    send_at
  )
  select
    (r->>'user_id')::uuid,
    (r->>'channel_id')::uuid,
    r->>'dedupe_key',
    r->>'kind',
    r->'payload',
    (r->>'send_at')::timestamptz
  from jsonb_array_elements(p_rows) as r
  on conflict (dedupe_key) do update
    set send_at = excluded.send_at,
        payload = excluded.payload
    where public.notification_outbox.status = 'pending';

  get diagnostics affected = row_count;
  return affected;
end;
$$;

revoke all on function public.upsert_pending_outbox_rows(jsonb)
  from public, anon, authenticated;
grant execute on function public.upsert_pending_outbox_rows(jsonb)
  to service_role;
