-- Phase 4: Hackathon and opportunity tracker schema, Row Level Security,
-- and reminder extensions for hackathon deadlines.
-- Conventions (SPEC section 7, DECISIONS D-019 & D-021):
--   - uuid PKs unless stated, created_at/updated_at in UTC
--   - ENABLE + FORCE ROW LEVEL SECURITY on every table
--   - Shared cache tables readable by authenticated, written only by service_role
--   - Per-user tables strictly isolated to user_id = auth.uid()
--   - Explicit grant all to service_role on every table

-- ---------------------------------------------------------------------------
-- 1. Shared cache: opportunities (CTFtime + optional feature-flagged Devpost)
-- ---------------------------------------------------------------------------
create table public.opportunities (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('ctftime', 'devpost')),
  external_id text not null check (char_length(trim(external_id)) between 1 and 128),
  title text not null check (char_length(trim(title)) between 1 and 300),
  url text not null check (char_length(url) between 1 and 2048),
  source_url text not null check (char_length(source_url) between 1 and 2048),
  mode text not null default 'online' check (mode in ('online', 'offline', 'hybrid')),
  location text null check (location is null or char_length(location) <= 200),
  prize_text text null check (prize_text is null or char_length(prize_text) <= 500),
  eligibility text null check (eligibility is null or char_length(eligibility) <= 300),
  starts_at timestamptz null,
  ends_at timestamptz null,
  registration_deadline timestamptz null,
  fetched_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (source, external_id)
);

create index opportunities_starts_at_idx
  on public.opportunities (starts_at);

create index opportunities_source_starts_at_idx
  on public.opportunities (source, starts_at);

create trigger opportunities_set_updated_at
before update on public.opportunities
for each row
execute function public.set_updated_at();

alter table public.opportunities enable row level security;
alter table public.opportunities force row level security;

create policy "opportunities_select_authenticated"
on public.opportunities
for select
to authenticated
using (true);

revoke all on table public.opportunities from anon, authenticated, public;
grant select on table public.opportunities to authenticated;
grant all on table public.opportunities to service_role;

-- ---------------------------------------------------------------------------
-- 2. Per-user: hackathon_cards
-- ---------------------------------------------------------------------------
create table public.hackathon_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  opportunity_id uuid null references public.opportunities (id) on delete set null,
  source text not null default 'manual' check (source in ('manual', 'link', 'ctftime', 'devpost')),
  source_url text null check (source_url is null or char_length(source_url) <= 2048),
  title text not null check (char_length(trim(title)) between 1 and 200),
  url text null check (url is null or char_length(url) <= 2048),
  status text not null default 'saved'
    check (status in ('saved', 'registered', 'building', 'submitted', 'archived')),
  position text collate "C" not null check (char_length(position) between 1 and 256),
  mode text not null default 'online' check (mode in ('online', 'offline', 'hybrid')),
  location text null check (location is null or char_length(location) <= 200),
  prize_text text null check (prize_text is null or char_length(prize_text) <= 300),
  eligibility text null check (eligibility is null or char_length(eligibility) <= 300),
  team_notes text not null default '' check (char_length(team_notes) <= 4000),
  notes text not null default '' check (char_length(notes) <= 20000),
  outcome text null
    check (outcome is null or outcome in ('won', 'placed', 'submitted', 'did_not_submit', 'skipped')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index hackathon_cards_user_status_pos_idx
  on public.hackathon_cards (user_id, status, position);

create index hackathon_cards_user_opportunity_idx
  on public.hackathon_cards (user_id, opportunity_id)
  where opportunity_id is not null;

create trigger hackathon_cards_set_updated_at
before update on public.hackathon_cards
for each row
execute function public.set_updated_at();

alter table public.hackathon_cards enable row level security;
alter table public.hackathon_cards force row level security;

create policy "hackathon_cards_select_own"
on public.hackathon_cards
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "hackathon_cards_insert_own"
on public.hackathon_cards
for insert
to authenticated
with check ((select auth.uid()) = user_id);

create policy "hackathon_cards_update_own"
on public.hackathon_cards
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "hackathon_cards_delete_own"
on public.hackathon_cards
for delete
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.hackathon_cards from anon, authenticated, public;
grant select, insert, update, delete on table public.hackathon_cards to authenticated;
grant all on table public.hackathon_cards to service_role;

-- ---------------------------------------------------------------------------
-- 3. Per-user (via parent card): card_deadlines
-- ---------------------------------------------------------------------------
create table public.card_deadlines (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.hackathon_cards (id) on delete cascade,
  kind text not null check (kind in ('idea', 'final', 'event', 'custom')),
  label text not null check (char_length(trim(label)) between 1 and 120),
  due_at timestamptz not null,
  done boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index card_deadlines_card_due_idx
  on public.card_deadlines (card_id, due_at);

create index card_deadlines_open_due_idx
  on public.card_deadlines (due_at)
  where done = false;

create trigger card_deadlines_set_updated_at
before update on public.card_deadlines
for each row
execute function public.set_updated_at();

alter table public.card_deadlines enable row level security;
alter table public.card_deadlines force row level security;

create policy "card_deadlines_select_own"
on public.card_deadlines
for select
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_deadlines.card_id
      and c.user_id = (select auth.uid())
  )
);

create policy "card_deadlines_insert_own"
on public.card_deadlines
for insert
to authenticated
with check (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_deadlines.card_id
      and c.user_id = (select auth.uid())
  )
);

create policy "card_deadlines_update_own"
on public.card_deadlines
for update
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_deadlines.card_id
      and c.user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_deadlines.card_id
      and c.user_id = (select auth.uid())
  )
);

create policy "card_deadlines_delete_own"
on public.card_deadlines
for delete
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_deadlines.card_id
      and c.user_id = (select auth.uid())
  )
);

revoke all on table public.card_deadlines from anon, authenticated, public;
grant select, insert, update, delete on table public.card_deadlines to authenticated;
grant all on table public.card_deadlines to service_role;

-- ---------------------------------------------------------------------------
-- 4. Per-user (via parent card): card_checklist
-- ---------------------------------------------------------------------------
create table public.card_checklist (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.hackathon_cards (id) on delete cascade,
  text text not null check (char_length(trim(text)) between 1 and 240),
  done boolean not null default false,
  position int not null default 0 check (position >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index card_checklist_card_pos_idx
  on public.card_checklist (card_id, position);

create trigger card_checklist_set_updated_at
before update on public.card_checklist
for each row
execute function public.set_updated_at();

alter table public.card_checklist enable row level security;
alter table public.card_checklist force row level security;

create policy "card_checklist_select_own"
on public.card_checklist
for select
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_checklist.card_id
      and c.user_id = (select auth.uid())
  )
);

create policy "card_checklist_insert_own"
on public.card_checklist
for insert
to authenticated
with check (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_checklist.card_id
      and c.user_id = (select auth.uid())
  )
);

create policy "card_checklist_update_own"
on public.card_checklist
for update
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_checklist.card_id
      and c.user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_checklist.card_id
      and c.user_id = (select auth.uid())
  )
);

create policy "card_checklist_delete_own"
on public.card_checklist
for delete
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_checklist.card_id
      and c.user_id = (select auth.uid())
  )
);

revoke all on table public.card_checklist from anon, authenticated, public;
grant select, insert, update, delete on table public.card_checklist to authenticated;
grant all on table public.card_checklist to service_role;

-- ---------------------------------------------------------------------------
-- 5. Per-user: templates (Template Vault; github.com URLs only)
-- ---------------------------------------------------------------------------
create table public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  repo_url text not null
    check (
      char_length(repo_url) <= 500
      and repo_url ~ '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
    ),
  stack text[] not null default '{}',
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index templates_user_created_idx
  on public.templates (user_id, created_at);

create trigger templates_set_updated_at
before update on public.templates
for each row
execute function public.set_updated_at();

alter table public.templates enable row level security;
alter table public.templates force row level security;

create policy "templates_select_own"
on public.templates
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "templates_insert_own"
on public.templates
for insert
to authenticated
with check ((select auth.uid()) = user_id);

create policy "templates_update_own"
on public.templates
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "templates_delete_own"
on public.templates
for delete
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.templates from anon, authenticated, public;
grant select, insert, update, delete on table public.templates to authenticated;
grant all on table public.templates to service_role;

-- ---------------------------------------------------------------------------
-- 6. Per-user join table: card_templates (both card & template must belong to user)
-- ---------------------------------------------------------------------------
create table public.card_templates (
  card_id uuid not null references public.hackathon_cards (id) on delete cascade,
  template_id uuid not null references public.templates (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (card_id, template_id)
);

create index card_templates_template_idx
  on public.card_templates (template_id);

create trigger card_templates_set_updated_at
before update on public.card_templates
for each row
execute function public.set_updated_at();

alter table public.card_templates enable row level security;
alter table public.card_templates force row level security;

create policy "card_templates_select_own"
on public.card_templates
for select
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_templates.card_id
      and c.user_id = (select auth.uid())
  )
  and exists (
    select 1
    from public.templates t
    where t.id = card_templates.template_id
      and t.user_id = (select auth.uid())
  )
);

create policy "card_templates_insert_own"
on public.card_templates
for insert
to authenticated
with check (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_templates.card_id
      and c.user_id = (select auth.uid())
  )
  and exists (
    select 1
    from public.templates t
    where t.id = card_templates.template_id
      and t.user_id = (select auth.uid())
  )
);

create policy "card_templates_delete_own"
on public.card_templates
for delete
to authenticated
using (
  exists (
    select 1
    from public.hackathon_cards c
    where c.id = card_templates.card_id
      and c.user_id = (select auth.uid())
  )
  and exists (
    select 1
    from public.templates t
    where t.id = card_templates.template_id
      and t.user_id = (select auth.uid())
  )
);

revoke all on table public.card_templates from anon, authenticated, public;
grant select, insert, delete on table public.card_templates to authenticated;
grant all on table public.card_templates to service_role;

-- ---------------------------------------------------------------------------
-- 7. Extend notification_prefs & notification_outbox for hackathon deadlines
-- ---------------------------------------------------------------------------
create or replace function public.valid_deadline_offsets(offsets int[])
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
      from unnest(offsets) as h
      where h < 1 or h > 336
    );
$$;

revoke all on function public.valid_deadline_offsets(int[]) from public;
grant execute on function public.valid_deadline_offsets(int[]) to authenticated, service_role;

alter table public.notification_prefs
  add column deadline_reminders_enabled boolean not null default true,
  add column deadline_hours_before int[] not null default '{72,24,6}'
    check (public.valid_deadline_offsets(deadline_hours_before));

alter table public.notification_outbox
  drop constraint if exists notification_outbox_kind_check;

alter table public.notification_outbox
  add constraint notification_outbox_kind_check
  check (kind in ('contest', 'deadline', 'upsolve_nudge', 'test'));
