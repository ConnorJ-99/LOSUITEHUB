-- MPS HQ: Grok tools, the way each person's own Grok Build agents make changes
-- in MPS-HQ (Connor, 2026-12-15: "yes im okay" to a new locked table). One row
-- per person: a hash of their personal connection key (never the key itself)
-- and their six permission switches, all off until they switch one on.
--
-- The key is made here and shown once. Only the grok-tools Edge Function reads
-- this table, to find whose key it was sent; then it acts as that person, so
-- Grok sees and changes only what that login can.
--
-- Safe to run more than once. A full run ends with a confirmation row.

create table if not exists public.grok_tool_access (
  user_id           uuid primary key,
  organization_id   uuid not null,
  -- SHA-256 of the key, in hex. Null = no key, or turned off.
  key_hash          text unique check (key_hash is null or key_hash ~ '^[0-9a-f]{64}$'),
  key_last4         text check (key_last4 is null or length(key_last4) = 4),
  key_made_at       timestamptz,
  last_used_at      timestamptz,
  can_read          boolean not null default false,
  can_tasks         boolean not null default false,
  can_notes         boolean not null default false,
  can_stage         boolean not null default false,
  can_loan_details  boolean not null default false,
  can_documents     boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint grok_tool_access_user_id_fkey
    foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint grok_tool_access_organization_id_fkey
    foreign key (organization_id) references public.organizations (id) on delete cascade
);

comment on table public.grok_tool_access is
  'Each person''s Grok tools key (SHA-256 hash only) and permission switches. RLS on with no policy: logins use the grok_tools_* functions; the grok-tools Edge Function reads it.';

-- RLS on with no policy: no login reads or writes it directly.
alter table public.grok_tool_access enable row level security;
revoke all on public.grok_tool_access from public, anon, authenticated;
grant select, insert, update, delete on public.grok_tool_access to service_role;

-- ---------------------------------------------------------------------------
-- What the Settings card may do, each for the signed-in person only.
-- ---------------------------------------------------------------------------

create or replace function public.grok_tools_status(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r public.grok_tool_access;
begin
  if auth.uid() is null or not exists (select 1 from public.organization_members m where m.user_id = auth.uid() and m.organization_id = p_organization_id) then
    raise exception 'You aren''t on this company''s team.';
  end if;
  select * into r from public.grok_tool_access a where a.user_id = auth.uid() and a.organization_id = p_organization_id;
  return jsonb_build_object(
    'connected', coalesce(r.key_hash is not null, false),
    'last4', r.key_last4,
    'madeAt', r.key_made_at,
    'lastUsedAt', r.last_used_at,
    'read', coalesce(r.can_read, false),
    'tasks', coalesce(r.can_tasks, false),
    'notes', coalesce(r.can_notes, false),
    'stage', coalesce(r.can_stage, false),
    'loanDetails', coalesce(r.can_loan_details, false),
    'documents', coalesce(r.can_documents, false)
  );
end;
$$;

-- Makes a new key (the old one stops working) and returns it once.
create or replace function public.grok_tools_new_key(p_organization_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if auth.uid() is null or not exists (select 1 from public.organization_members m where m.user_id = auth.uid() and m.organization_id = p_organization_id) then
    raise exception 'You aren''t on this company''s team.';
  end if;
  -- Two random UUIDs: 244 random bits.
  v_key := 'mpsg_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.grok_tool_access as a (user_id, organization_id, key_hash, key_last4, key_made_at, last_used_at)
  values (auth.uid(), p_organization_id, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), right(v_key, 4), now(), null)
  on conflict (user_id) do update
    set organization_id = excluded.organization_id, key_hash = excluded.key_hash, key_last4 = excluded.key_last4,
        key_made_at = excluded.key_made_at, last_used_at = null, updated_at = now();
  return v_key;
end;
$$;

-- Turn off: the key stops working at once. The switches are kept.
create or replace function public.grok_tools_turn_off(p_organization_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.grok_tool_access
    set key_hash = null, key_last4 = null, key_made_at = null, last_used_at = null, updated_at = now()
    where user_id = auth.uid() and organization_id = p_organization_id;
end;
$$;

create or replace function public.grok_tools_set_permission(p_organization_id uuid, p_permission text, p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.organization_members m where m.user_id = auth.uid() and m.organization_id = p_organization_id) then
    raise exception 'You aren''t on this company''s team.';
  end if;
  if p_permission not in ('read', 'tasks', 'notes', 'stage', 'loanDetails', 'documents') then
    raise exception 'Unknown permission.';
  end if;
  insert into public.grok_tool_access (user_id, organization_id) values (auth.uid(), p_organization_id)
    on conflict (user_id) do nothing;
  update public.grok_tool_access set
    can_read         = case when p_permission = 'read' then coalesce(p_on, false) else can_read end,
    can_tasks        = case when p_permission = 'tasks' then coalesce(p_on, false) else can_tasks end,
    can_notes        = case when p_permission = 'notes' then coalesce(p_on, false) else can_notes end,
    can_stage        = case when p_permission = 'stage' then coalesce(p_on, false) else can_stage end,
    can_loan_details = case when p_permission = 'loanDetails' then coalesce(p_on, false) else can_loan_details end,
    can_documents    = case when p_permission = 'documents' then coalesce(p_on, false) else can_documents end,
    updated_at = now()
  where user_id = auth.uid() and organization_id = p_organization_id;
end;
$$;

revoke all on function public.grok_tools_status(uuid) from public, anon;
revoke all on function public.grok_tools_new_key(uuid) from public, anon;
revoke all on function public.grok_tools_turn_off(uuid) from public, anon;
revoke all on function public.grok_tools_set_permission(uuid, text, boolean) from public, anon;
grant execute on function public.grok_tools_status(uuid) to authenticated;
grant execute on function public.grok_tools_new_key(uuid) to authenticated;
grant execute on function public.grok_tools_turn_off(uuid) to authenticated;
grant execute on function public.grok_tools_set_permission(uuid, text, boolean) to authenticated;

-- A person removed from the team loses their key and switches.
create or replace function public.grok_tool_access_member_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.grok_tool_access where user_id = old.user_id and organization_id = old.organization_id;
  return null;
end;
$$;
revoke all on function public.grok_tool_access_member_removed() from public, anon, authenticated;
drop trigger if exists organization_members_removed_grok_tools on public.organization_members;
create trigger organization_members_removed_grok_tools after delete on public.organization_members
  for each row execute function public.grok_tool_access_member_removed();

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ Grok tools installed' as result,
  (select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'grok_tool_access') as rls_on,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'grok_tool_access') as policies_should_be_0,
  has_table_privilege('authenticated', 'public.grok_tool_access', 'SELECT') as logins_can_read_should_be_false,
  (select count(*) from pg_proc where proname in ('grok_tools_status', 'grok_tools_new_key', 'grok_tools_turn_off', 'grok_tools_set_permission')) as functions_should_be_4,
  (select count(*) from pg_trigger where tgname = 'organization_members_removed_grok_tools') as removal_trigger;
