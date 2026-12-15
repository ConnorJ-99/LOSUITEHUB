-- MPS HQ: Grok tools can add new clients (Connor, 2026-12-15: "i want grok to
-- be able to add clients too, not delete, just add"). A seventh switch in
-- Settings → Grok, "Add new clients", off for everyone until they turn it on.
-- The grok-tools Edge Function's create_client makes the new lead through the
-- same create_lead() as New Lead, as that person. Nothing here deletes.
--
-- Needs 20270326000000_grok_tools.sql first. Safe to run more than once.
-- A full run ends with a confirmation row.

alter table public.grok_tool_access
  add column if not exists can_clients boolean not null default false;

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
    'documents', coalesce(r.can_documents, false),
    'clients', coalesce(r.can_clients, false)
  );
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
  if p_permission not in ('read', 'tasks', 'notes', 'stage', 'loanDetails', 'documents', 'clients') then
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
    can_clients      = case when p_permission = 'clients' then coalesce(p_on, false) else can_clients end,
    updated_at = now()
  where user_id = auth.uid() and organization_id = p_organization_id;
end;
$$;

revoke all on function public.grok_tools_status(uuid) from public, anon;
revoke all on function public.grok_tools_set_permission(uuid, text, boolean) from public, anon;
grant execute on function public.grok_tools_status(uuid) to authenticated;
grant execute on function public.grok_tools_set_permission(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ Grok tools: add clients installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'grok_tool_access' and column_name = 'can_clients') as clients_switch_should_be_1,
  (select count(*) from public.grok_tool_access where can_clients) as switched_on_should_be_0_at_first,
  position('''clients''' in pg_get_functiondef('public.grok_tools_set_permission(uuid, text, boolean)'::regprocedure)) > 0 as switch_accepts_clients,
  has_table_privilege('authenticated', 'public.grok_tool_access', 'SELECT') as logins_can_read_should_be_false;
