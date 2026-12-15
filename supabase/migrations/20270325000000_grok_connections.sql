-- MPS HQ: each loan officer's Grok key for Agent Studio (Connor, 2026-12-15:
-- "the loan officers will have to enter their grok api"; key kept in
-- Supabase, locked). One row per person. Only the `agents` Edge Function reads
-- it, with the service role: no login can select it, not even its owner. The
-- app only ever sees "connected, ends in 1234".
--
-- Safe to run more than once. A full run ends with a confirmation row.

create table if not exists public.grok_connections (
  user_id          uuid primary key,
  organization_id  uuid not null,
  api_key          text not null check (length(api_key) between 10 and 400),
  key_last4        text not null check (length(key_last4) between 1 and 4),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint grok_connections_user_id_fkey
    foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint grok_connections_organization_id_fkey
    foreign key (organization_id) references public.organizations (id) on delete cascade
);

comment on table public.grok_connections is
  'Each person''s Grok API key for Agent Studio. Read only by the agents Edge Function (service role); RLS on with no policy, so no login can read it.';

-- RLS on with no policy: no login gets in.
alter table public.grok_connections enable row level security;
revoke all on public.grok_connections from public, anon, authenticated;
grant select, insert, update, delete on public.grok_connections to service_role;

-- A person removed from the team loses their saved key.
create or replace function public.grok_connection_member_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.grok_connections where user_id = old.user_id and organization_id = old.organization_id;
  return null;
end;
$$;
revoke all on function public.grok_connection_member_removed() from public, anon, authenticated;
drop trigger if exists organization_members_removed_grok on public.organization_members;
create trigger organization_members_removed_grok after delete on public.organization_members
  for each row execute function public.grok_connection_member_removed();

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ Grok connections installed' as result,
  (select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'grok_connections') as rls_on,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'grok_connections') as policies_should_be_0,
  has_table_privilege('authenticated', 'public.grok_connections', 'SELECT') as logins_can_read_should_be_false,
  (select count(*) from pg_trigger where tgname = 'organization_members_removed_grok') as removal_trigger;
