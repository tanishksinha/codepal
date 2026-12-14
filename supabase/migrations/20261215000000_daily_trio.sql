-- Phase 2: Daily Trio tables, CSES seed, profile tag visibility, and Row Level Security.
-- Conventions (SPEC section 7): created_at and updated_at in UTC,
-- ENABLE + FORCE ROW LEVEL SECURITY on every table, minimal column-level grants for authenticated.

-- ---------------------------------------------------------------------------
-- 1. Extend public.profiles with Daily Trio tag-visibility preference
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column show_trio_tags boolean not null default false;

grant update (show_trio_tags) on table public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Shared cache: cses_problems (read-only for authenticated, written by server)
-- ---------------------------------------------------------------------------
create table public.cses_problems (
  task_id int primary key check (task_id > 0),
  title text not null check (char_length(title) between 1 and 200),
  category text not null check (char_length(category) between 1 and 100),
  sort_order int not null unique check (sort_order > 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index cses_problems_sort_order_idx on public.cses_problems (sort_order asc);

create trigger cses_problems_set_updated_at
before update on public.cses_problems
for each row
execute function public.set_updated_at();

alter table public.cses_problems enable row level security;
alter table public.cses_problems force row level security;

create policy "cses_problems_select_authenticated"
on public.cses_problems
for select
to authenticated
using (true);

revoke all on table public.cses_problems from anon, authenticated, public;
grant select on table public.cses_problems to authenticated;

-- Idempotent seed synchronized with supabase/seed/cses_problems.json (checked by tests/unit/trio/cses-seed.test.ts).
insert into public.cses_problems (task_id, title, category, sort_order) values
  (1068, 'Weird Algorithm', 'Introductory Problems', 1),
  (1083, 'Missing Number', 'Introductory Problems', 2),
  (1069, 'Repetitions', 'Introductory Problems', 3),
  (1094, 'Increasing Array', 'Introductory Problems', 4),
  (1070, 'Permutations', 'Introductory Problems', 5),
  (1092, 'Two Sets', 'Introductory Problems', 6),
  (1617, 'Bit Strings', 'Introductory Problems', 7),
  (1618, 'Trailing Zeros', 'Introductory Problems', 8),
  (1622, 'Creating Strings', 'Introductory Problems', 9),
  (1623, 'Apple Division', 'Introductory Problems', 10),
  (1621, 'Distinct Numbers', 'Sorting and Searching', 11),
  (1084, 'Apartments', 'Sorting and Searching', 12),
  (1090, 'Ferris Wheel', 'Sorting and Searching', 13),
  (1091, 'Concert Tickets', 'Sorting and Searching', 14),
  (1619, 'Restaurant Customers', 'Sorting and Searching', 15),
  (1629, 'Movie Festival', 'Sorting and Searching', 16),
  (1640, 'Sum of Two Values', 'Sorting and Searching', 17),
  (1643, 'Maximum Subarray Sum', 'Sorting and Searching', 18),
  (1074, 'Stick Lengths', 'Sorting and Searching', 19),
  (1620, 'Factory Machines', 'Sorting and Searching', 20),
  (1633, 'Dice Combinations', 'Dynamic Programming', 21),
  (1634, 'Minimizing Coins', 'Dynamic Programming', 22),
  (1635, 'Coin Combinations I', 'Dynamic Programming', 23),
  (1636, 'Coin Combinations II', 'Dynamic Programming', 24),
  (1637, 'Removing Digits', 'Dynamic Programming', 25),
  (1638, 'Grid Paths I', 'Dynamic Programming', 26),
  (1158, 'Book Shop', 'Dynamic Programming', 27),
  (1746, 'Array Description', 'Dynamic Programming', 28),
  (1639, 'Edit Distance', 'Dynamic Programming', 29),
  (1745, 'Money Sums', 'Dynamic Programming', 30),
  (1145, 'Increasing Subsequence', 'Dynamic Programming', 31),
  (1192, 'Counting Rooms', 'Graph Algorithms', 32),
  (1193, 'Labyrinth', 'Graph Algorithms', 33),
  (1666, 'Building Roads', 'Graph Algorithms', 34),
  (1667, 'Message Route', 'Graph Algorithms', 35),
  (1668, 'Building Teams', 'Graph Algorithms', 36),
  (1669, 'Round Trip', 'Graph Algorithms', 37),
  (1194, 'Monsters', 'Graph Algorithms', 38),
  (1671, 'Shortest Routes I', 'Graph Algorithms', 39),
  (1672, 'Shortest Routes II', 'Graph Algorithms', 40),
  (1679, 'Course Schedule', 'Graph Algorithms', 41),
  (1675, 'Road Reparation', 'Graph Algorithms', 42),
  (1646, 'Static Range Sum Queries', 'Range Queries', 43),
  (1647, 'Static Range Minimum Queries', 'Range Queries', 44),
  (1648, 'Dynamic Range Sum Queries', 'Range Queries', 45),
  (1649, 'Dynamic Range Minimum Queries', 'Range Queries', 46),
  (1650, 'Range Xor Queries', 'Range Queries', 47),
  (1651, 'Range Update Queries', 'Range Queries', 48),
  (1652, 'Forest Queries', 'Range Queries', 49),
  (1674, 'Subordinates', 'Tree Algorithms', 50),
  (1130, 'Tree Matching', 'Tree Algorithms', 51),
  (1131, 'Tree Diameter', 'Tree Algorithms', 52),
  (1132, 'Tree Distances I', 'Tree Algorithms', 53),
  (1687, 'Company Queries I', 'Tree Algorithms', 54),
  (1688, 'Company Queries II', 'Tree Algorithms', 55),
  (1095, 'Exponentiation', 'Mathematics', 56),
  (1712, 'Exponentiation II', 'Mathematics', 57),
  (1713, 'Counting Divisors', 'Mathematics', 58),
  (1081, 'Common Divisors', 'Mathematics', 59),
  (1079, 'Binomial Coefficients', 'Mathematics', 60)
on conflict (task_id) do update set
  title = excluded.title,
  category = excluded.category,
  sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------------
-- 3. Per-user: daily_trio (select own; written only by server to enforce swap-once)
-- ---------------------------------------------------------------------------
create table public.daily_trio (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  slot text not null check (slot in ('warmup', 'stretch', 'cses')),
  problem_ref jsonb not null,
  swapped boolean not null default false,
  completed_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, day, slot)
);

create index daily_trio_user_day_idx on public.daily_trio (user_id, day desc);

create trigger daily_trio_set_updated_at
before update on public.daily_trio
for each row
execute function public.set_updated_at();

alter table public.daily_trio enable row level security;
alter table public.daily_trio force row level security;

create policy "daily_trio_select_own"
on public.daily_trio
for select
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.daily_trio from anon, authenticated, public;
grant select on table public.daily_trio to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Per-user: cses_progress (select/insert/delete own for manual CSES tick-off)
-- ---------------------------------------------------------------------------
create table public.cses_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  task_id int not null references public.cses_problems (task_id) on delete cascade,
  done_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, task_id)
);

create trigger cses_progress_set_updated_at
before update on public.cses_progress
for each row
execute function public.set_updated_at();

alter table public.cses_progress enable row level security;
alter table public.cses_progress force row level security;

create policy "cses_progress_select_own"
on public.cses_progress
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "cses_progress_insert_own"
on public.cses_progress
for insert
to authenticated
with check ((select auth.uid()) = user_id);

create policy "cses_progress_delete_own"
on public.cses_progress
for delete
to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.cses_progress from anon, authenticated, public;
grant select, insert, delete on table public.cses_progress to authenticated;
