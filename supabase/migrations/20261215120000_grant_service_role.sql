-- Fix: Explicitly grant table privileges to service_role across all public tables.
-- On hosted Supabase, running `revoke all on table ... from anon, authenticated, public;`
-- can leave service_role without table grants (causing 42501 permission denied even though
-- service_role has BYPASSRLS). See docs/DECISIONS.md (D-019).

grant usage on schema public to service_role;

grant all on table
  public.profiles,
  public.cf_contests,
  public.cf_problems,
  public.cf_submissions,
  public.sync_state,
  public.upsolve_items,
  public.ics_tokens,
  public.cses_problems,
  public.daily_trio,
  public.cses_progress
to service_role;

alter default privileges in schema public
  grant all on tables to service_role;
