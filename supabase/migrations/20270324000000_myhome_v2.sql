-- MPS HQ: MyHome, trimmed to properties, pre-approval letters and loan
-- estimates (Connor, 2026-12-14). Safe to run more than once. Adds only:
-- nothing is deleted, and the 6-digit codes stay in borrower_accounts unused.
--
-- 1. myhome_modules            the company's on/off switch for each part of
--                              MyHome (no row = the default: properties,
--                              letters and estimates on, everything else off).
-- 2. myhome_module_overrides   one borrower's own on/off (no row = company default).
-- 3. myhome_passcodes          a bcrypt hash per account, never the passcode;
--                              whether it must be changed, when a temporary one
--                              expires, wrong tries and the lock.
-- 4. myhome_sessions           the sign-ins the myhome function made. Any other
--                              session of a MyHome login is refused.
-- 5. What a borrower can read  myhome_my_view(), tied to their own login and
--                              session; a PDF opens only when it is in that view. RLS still shows a MyHome login
--                              nothing in loans, properties or loan_documents:
--                              RLS hides rows, not columns, and those rows hold
--                              notes and figures that aren't the borrower's.
-- 6. Sessions end              when access is turned off, the passcode is reset
--                              or set, the file changes loan officer, or (the
--                              team) a person's role changes or they are removed.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1 and 2. Switches
-- ---------------------------------------------------------------------------

-- Every module, in order. Mirrored in supabase/functions/myhome/access.ts (a test keeps them equal).
create or replace function public.myhome_module_list()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['properties', 'letters', 'estimates', 'progress', 'uploads', 'signing', 'home_requests', 'closing_documents', 'home_value', 'options', 'readiness', 'assets', 'budget', 'applications'];
$$;

create table if not exists public.myhome_modules (
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  module           text not null check (module = any (public.myhome_module_list())),
  enabled          boolean not null,
  updated_by       uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, module)
);

create table if not exists public.myhome_module_overrides (
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  contact_id       uuid not null,
  module           text not null check (module = any (public.myhome_module_list())),
  enabled          boolean not null,
  updated_by       uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at       timestamptz not null default now(),
  primary key (contact_id, module),
  constraint myhome_module_overrides_contact_fkey
    foreign key (contact_id, organization_id) references public.contacts (id, organization_id) on delete cascade
);

create index if not exists myhome_module_overrides_org_idx on public.myhome_module_overrides (organization_id);

drop trigger if exists myhome_modules_set_updated_at on public.myhome_modules;
create trigger myhome_modules_set_updated_at before update on public.myhome_modules
  for each row execute function public.set_updated_at();
drop trigger if exists myhome_module_overrides_set_updated_at on public.myhome_module_overrides;
create trigger myhome_module_overrides_set_updated_at before update on public.myhome_module_overrides
  for each row execute function public.set_updated_at();

alter table public.myhome_modules enable row level security;
drop policy if exists "members read myhome modules" on public.myhome_modules;
create policy "members read myhome modules" on public.myhome_modules
  for select to authenticated using (public.is_org_member(organization_id));
drop policy if exists "owners and admins add myhome modules" on public.myhome_modules;
create policy "owners and admins add myhome modules" on public.myhome_modules
  for insert to authenticated with check (public.has_org_role(organization_id, array['owner', 'admin']::public.org_role[]));
drop policy if exists "owners and admins change myhome modules" on public.myhome_modules;
create policy "owners and admins change myhome modules" on public.myhome_modules
  for update to authenticated
  using (public.has_org_role(organization_id, array['owner', 'admin']::public.org_role[]))
  with check (public.has_org_role(organization_id, array['owner', 'admin']::public.org_role[]));
revoke all on public.myhome_modules from anon;
revoke delete on public.myhome_modules from authenticated;

alter table public.myhome_module_overrides enable row level security;
drop policy if exists "people who see the person read their myhome modules" on public.myhome_module_overrides;
create policy "people who see the person read their myhome modules" on public.myhome_module_overrides
  for select to authenticated using (public.can_see_contact(contact_id));
drop policy if exists "people who see the person add their myhome modules" on public.myhome_module_overrides;
create policy "people who see the person add their myhome modules" on public.myhome_module_overrides
  for insert to authenticated with check (public.can_see_contact(contact_id) and public.is_org_member(organization_id));
drop policy if exists "people who see the person change their myhome modules" on public.myhome_module_overrides;
create policy "people who see the person change their myhome modules" on public.myhome_module_overrides
  for update to authenticated using (public.can_see_contact(contact_id))
  with check (public.can_see_contact(contact_id) and public.is_org_member(organization_id));
-- "Use company default" takes the row away.
drop policy if exists "people who see the person clear their myhome modules" on public.myhome_module_overrides;
create policy "people who see the person clear their myhome modules" on public.myhome_module_overrides
  for delete to authenticated using (public.can_see_contact(contact_id));
revoke all on public.myhome_module_overrides from anon;

-- The borrower's own choice, else the company's, else the default (the first three on).
create or replace function public.myhome_module_on(p_contact uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select o.enabled from public.myhome_module_overrides o where o.contact_id = p_contact and o.module = p_module),
    (select m.enabled from public.myhome_modules m join public.contacts c on c.organization_id = m.organization_id where c.id = p_contact and m.module = p_module),
    p_module in ('properties', 'letters', 'estimates'));
$$;

-- ---------------------------------------------------------------------------
-- 3 and 4. Passcodes and sessions (no login reads these, the server only)
-- ---------------------------------------------------------------------------

create table if not exists public.myhome_passcodes (
  account_id            uuid primary key references public.borrower_accounts (id) on delete cascade,
  passcode_hash         text not null check (passcode_hash like '$2%'),
  must_change_passcode  boolean not null default true,
  temporary_expires_at  timestamptz,
  failed_tries          smallint not null default 0,
  locked_until          timestamptz,
  changed_at            timestamptz not null default now(),
  constraint myhome_passcodes_temporary_expires check (not must_change_passcode or temporary_expires_at is not null)
);

create table if not exists public.myhome_sessions (
  session_id  uuid primary key,
  account_id  uuid not null references public.borrower_accounts (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists myhome_sessions_account_idx on public.myhome_sessions (account_id);

-- RLS on with no policy: no login gets in.
alter table public.myhome_passcodes enable row level security;
alter table public.myhome_sessions enable row level security;
revoke all on public.myhome_passcodes from anon, authenticated;
revoke all on public.myhome_sessions from anon, authenticated;

alter table public.myhome_events drop constraint if exists myhome_events_kind_check;
alter table public.myhome_events add constraint myhome_events_kind_check check (kind in (
  'invited', 'new_code', 'turned_off', 'code_sent', 'code_wrong', 'code_refused', 'signed_in', 'opened',
  'upload', 'pdf', 'home_request', 'numbers_updated',
  'recheck_requested', 'value_check_requested', 'refi_check_requested', 'equity_check_requested', 'start_new', 'start_new_requested',
  'self_signup', 'linked',
  'passcode_reset', 'passcode_set', 'passcode_wrong', 'passcode_locked', 'signed_out'));

-- Signs an account out everywhere.
create or replace function public.myhome_end_sessions(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.myhome_sessions where account_id = p_account;
  delete from auth.sessions s using public.borrower_accounts a where a.id = p_account and s.user_id = a.user_id;
end;
$$;

-- A new temporary passcode (7 days): the old one, the old link and every session stop working.
-- Returns the new link token. Called only by the myhome function, after it checked the team member.
create or replace function public.myhome_set_temporary(p_account uuid, p_passcode text, p_by uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.borrower_accounts;
begin
  if p_passcode !~ '^[A-Z2-9]{8}$' then
    raise exception 'That temporary passcode isn''t valid.';
  end if;
  update public.borrower_accounts
  set status = 'invited', invite_token = public.myhome_new_token(), code_sent_at = null,
      invited_by = p_by, invited_at = now(), turned_off_at = null, turned_off_by = null
  where id = p_account
  returning * into a;
  if a.id is null then
    raise exception 'That MyHome account is gone.';
  end if;
  insert into public.myhome_passcodes (account_id, passcode_hash, must_change_passcode, temporary_expires_at)
  values (a.id, extensions.crypt(p_passcode, extensions.gen_salt('bf', 10)), true, now() + interval '7 days')
  on conflict (account_id) do update
  set passcode_hash = excluded.passcode_hash, must_change_passcode = true, temporary_expires_at = excluded.temporary_expires_at,
      failed_tries = 0, locked_until = null, changed_at = now();
  perform public.myhome_end_sessions(a.id);
  insert into public.myhome_events (organization_id, account_id, contact_id, kind, created_by)
  values (a.organization_id, a.id, a.contact_id, 'passcode_reset', p_by);
  return a.invite_token;
end;
$$;

-- Checks a typed passcode: ok, must_change, wrong, locked or expired. Five wrong tries lock it for 15 minutes.
-- The row is locked while it checks, so tries sent at the same moment are counted one by one.
-- No account (null) takes as long and says wrong.
create or replace function public.myhome_check_passcode(p_account uuid, p_passcode text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.myhome_passcodes;
  a public.borrower_accounts;
  v_typed text := left(coalesce(p_passcode, ''), 64);
begin
  select * into p from public.myhome_passcodes where account_id = p_account for update;
  select * into a from public.borrower_accounts where id = p_account;
  if p.account_id is null or a.status = 'off' then
    perform extensions.crypt(v_typed, extensions.gen_salt('bf', 10));
    return 'wrong';
  end if;
  if p.locked_until > now() then
    return 'locked';
  end if;
  -- A temporary passcode is capitals and digits; small letters or a space are fine.
  if p.must_change_passcode then
    v_typed := upper(regexp_replace(v_typed, '[\s-]', '', 'g'));
  end if;
  if extensions.crypt(v_typed, p.passcode_hash) <> p.passcode_hash then
    if p.failed_tries + 1 >= 5 then
      update public.myhome_passcodes set failed_tries = 0, locked_until = now() + interval '15 minutes' where account_id = a.id;
      insert into public.myhome_events (organization_id, account_id, contact_id, kind) values (a.organization_id, a.id, a.contact_id, 'passcode_locked');
      return 'locked';
    end if;
    update public.myhome_passcodes set failed_tries = p.failed_tries + 1 where account_id = a.id;
    insert into public.myhome_events (organization_id, account_id, contact_id, kind) values (a.organization_id, a.id, a.contact_id, 'passcode_wrong');
    return 'wrong';
  end if;
  if p.must_change_passcode and p.temporary_expires_at <= now() then
    return 'expired';
  end if;
  update public.myhome_passcodes set failed_tries = 0, locked_until = null where account_id = a.id;
  return case when p.must_change_passcode then 'must_change' else 'ok' end;
end;
$$;

-- The borrower's own passcode, at their first sign-in: the temporary one stops working and any other session ends.
create or replace function public.myhome_set_own(p_account uuid, p_session uuid, p_passcode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.myhome_passcodes;
  a public.borrower_accounts;
begin
  select * into p from public.myhome_passcodes where account_id = p_account for update;
  select * into a from public.borrower_accounts where id = p_account;
  if p.account_id is null or a.status = 'off' or not exists (select 1 from public.myhome_sessions s where s.session_id = p_session and s.account_id = p_account) then
    raise exception 'Please sign in again.';
  end if;
  if not p.must_change_passcode then
    raise exception 'Your passcode is already set. Ask your loan officer to reset it.';
  end if;
  if p.temporary_expires_at <= now() then
    raise exception 'Your temporary passcode has expired. Ask your loan officer for a new one.';
  end if;
  if p_passcode is null or length(p_passcode) < 6 or length(p_passcode) > 64 then
    raise exception 'Use at least 6 characters.';
  end if;
  if extensions.crypt(upper(p_passcode), p.passcode_hash) = p.passcode_hash then
    raise exception 'Pick a passcode that is different from the temporary one.';
  end if;
  update public.myhome_passcodes
  set passcode_hash = extensions.crypt(p_passcode, extensions.gen_salt('bf', 10)), must_change_passcode = false,
      temporary_expires_at = null, failed_tries = 0, locked_until = null, changed_at = now()
  where account_id = p_account;
  update public.borrower_accounts set status = 'active', activated_at = coalesce(activated_at, now()), last_signed_in_at = now() where id = p_account;
  delete from public.myhome_sessions where account_id = p_account and session_id <> p_session;
  delete from auth.sessions where user_id = a.user_id and id <> p_session;
  insert into public.myhome_events (organization_id, account_id, contact_id, kind) values (a.organization_id, a.id, a.contact_id, 'passcode_set');
end;
$$;

-- Remembers a sign-in the function made (and forgets ones that are over).
create or replace function public.myhome_add_session(p_account uuid, p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.myhome_sessions m where m.account_id = p_account and not exists (select 1 from auth.sessions s where s.id = m.session_id);
  insert into public.myhome_sessions (session_id, account_id) values (p_session, p_account) on conflict (session_id) do nothing;
end;
$$;

-- Is this a live MyHome sign-in (one the function made, access on, own passcode set), and may it use this module?
-- The myhome, sign and apply functions all ask this.
create or replace function public.myhome_session_ok(p_user uuid, p_session uuid, p_module text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.borrower_accounts a
    join public.myhome_sessions s on s.account_id = a.id and s.session_id = p_session
    join public.myhome_passcodes p on p.account_id = a.id
    where a.user_id = p_user and a.status = 'active' and not p.must_change_passcode
      and (p_module is null or public.myhome_module_on(a.contact_id, p_module)));
$$;

-- The 6-digit code is no longer a way in, so nobody needs to read it.
revoke all on function public.myhome_code_for_copy(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. What a borrower sees
-- ---------------------------------------------------------------------------

-- One person's MyHome: the modules that are on, and only approved fields from their own files (lost ones left out).
-- p_only_loan limits it to one file (the team's preview, or a self-made account not linked yet).
create or replace function public.myhome_view_for(p_contact uuid, p_only_loan uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select l.id, l.purpose, l.subject_property_id, l.purchase_price, l.created_at
    from public.loan_borrowers lb
    join public.loans l on l.id = lb.loan_id
    where lb.contact_id = p_contact and l.stage <> 'lost' and (p_only_loan is null or l.id = p_only_loan)
  ),
  homes as (
    select p.id, p.loan_id, p.address_line, p.city, p.state, p.zip, p.status, m.created_at,
           coalesce(p.id = m.subject_property_id, false) as is_subject,
           case when p.id = m.subject_property_id and m.purpose = 'purchase' then coalesce(m.purchase_price, p.list_price) else p.list_price end as price
    from mine m
    join public.properties p on p.loan_id = m.id
    where public.myhome_module_on(p_contact, 'properties')
      -- Homes for this loan: not ones they passed on, nor other real estate they own.
      and (p.status in ('interested', 'offer_made', 'under_contract') or (p.id = m.subject_property_id and p.status <> 'passed'))
  ),
  docs as (
    select d.id, d.loan_id, d.kind, d.property_id, d.published_at, pr.address_line, pr.city, pl.expires_on, pl.purchase_price
    from mine m
    join public.loan_documents d on d.loan_id = m.id and d.published_at is not null
    left join public.properties pr on pr.id = d.property_id
    left join lateral (select x.expires_on, x.purchase_price from public.preapproval_letters x where x.document_id = d.id limit 1) pl on true
    where (d.kind = 'preapproval_letter' and public.myhome_module_on(p_contact, 'letters'))
       or (d.kind in ('fee_worksheet', 'loan_comparison') and public.myhome_module_on(p_contact, 'estimates'))
  )
  select jsonb_build_object(
    'firstName', (select c.first_name from public.contacts c where c.id = p_contact),
    'modules', (select coalesce(jsonb_agg(k order by n), '[]'::jsonb) from unnest(public.myhome_module_list()) with ordinality as t (k, n)
                where public.myhome_module_on(p_contact, k)),
    'properties', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'loanId', h.loan_id, 'address', h.address_line, 'city', h.city, 'state', h.state, 'zip', h.zip, 'price', h.price, 'status', h.status, 'isSubject', h.is_subject)
                                             order by h.created_at desc, h.is_subject desc, h.address_line), '[]'::jsonb) from homes h),
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'loanId', d.loan_id, 'kind', d.kind, 'propertyId', d.property_id, 'address', d.address_line, 'city', d.city, 'sharedAt', d.published_at, 'expiresOn', d.expires_on, 'price', d.purchase_price)
                                            order by d.published_at desc), '[]'::jsonb) from docs d)
  );
$$;

-- The signed-in borrower's own MyHome. Nothing is passed in: auth.uid() and the session say whose it is.
-- Null when they aren't a MyHome borrower, access is off, the passcode must be changed, or the session has ended.
create or replace function public.myhome_my_view()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.myhome_view_for(a.contact_id, case when a.self_made and a.linked_at is null then coalesce(a.limited_to_loan_id, '00000000-0000-0000-0000-000000000000'::uuid) end)
  from public.borrower_accounts a
  where a.user_id = auth.uid() and public.myhome_session_ok(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid);
$$;

-- For the team: where each person's MyHome stands (people they can see only; never a passcode or the link).
create or replace function public.myhome_status(p_contacts uuid[])
returns table (contact_id uuid, account_id uuid, state text, invited_at timestamptz, expires_at timestamptz, last_signed_in_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.contact_id, a.id,
    case when a.status = 'off' then 'off'
         when p.account_id is null then 'not_invited'
         when not p.must_change_passcode then 'active'
         when p.temporary_expires_at <= now() then 'expired'
         else 'invited' end,
    a.invited_at, p.temporary_expires_at, a.last_signed_in_at
  from public.borrower_accounts a
  left join public.myhome_passcodes p on p.account_id = a.id
  where a.contact_id = any (p_contacts) and public.can_see_contact(a.contact_id);
$$;

-- Who may run what: the server's own, the borrower's one, the team's one.
do $$
declare
  f text;
begin
  foreach f in array array['myhome_module_on(uuid, text)', 'myhome_end_sessions(uuid)', 'myhome_set_temporary(uuid, text, uuid)', 'myhome_check_passcode(uuid, text)',
    'myhome_set_own(uuid, uuid, text)', 'myhome_add_session(uuid, uuid)', 'myhome_session_ok(uuid, uuid, text)', 'myhome_view_for(uuid, uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['myhome_my_view()', 'myhome_status(uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. When sessions end
-- ---------------------------------------------------------------------------

-- As before, and now they are signed out at once and their passcode is gone: inviting them again makes a new one.
create or replace function public.turn_off_myhome(p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account public.borrower_accounts;
begin
  select * into v_account from public.borrower_accounts where id = p_account_id;
  if v_account.id is null or not public.can_see_contact(v_account.contact_id) or not public.is_org_member(v_account.organization_id) then
    raise exception 'That MyHome account isn''t one you can see.';
  end if;
  if v_account.status = 'off' then
    return;
  end if;
  update public.borrower_accounts set status = 'off', turned_off_at = now(), turned_off_by = auth.uid() where id = p_account_id;
  perform public.myhome_end_sessions(p_account_id);
  delete from public.myhome_passcodes where account_id = p_account_id;
  insert into public.myhome_events (organization_id, account_id, contact_id, kind, created_by)
  values (v_account.organization_id, v_account.id, v_account.contact_id, 'turned_off', auth.uid());
end;
$$;

revoke all on function public.turn_off_myhome(uuid) from public, anon;
grant execute on function public.turn_off_myhome(uuid) to authenticated;

-- A file handed to another loan officer: its borrowers sign in again (their passcode still works).
create or replace function public.myhome_lo_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
begin
  for a in
    select distinct b.id, b.organization_id, b.contact_id
    from public.loan_borrowers lb
    join public.borrower_accounts b on b.contact_id = lb.contact_id
    join public.myhome_sessions s on s.account_id = b.id
    where lb.loan_id = new.id
  loop
    perform public.myhome_end_sessions(a.id);
    insert into public.myhome_events (organization_id, account_id, contact_id, loan_id, kind, created_by)
    values (a.organization_id, a.id, a.contact_id, new.id, 'signed_out', (select p.id from public.profiles p where p.id = auth.uid()));
  end loop;
  return null;
end;
$$;
revoke all on function public.myhome_lo_changed() from public, anon, authenticated;
drop trigger if exists loans_myhome_lo_changed on public.loans;
create trigger loans_myhome_lo_changed after update of assigned_lo_id on public.loans
  for each row when (old.assigned_lo_id is not null and new.assigned_lo_id is distinct from old.assigned_lo_id)
  execute function public.myhome_lo_changed();

-- A team member whose role changed, or who was removed, signs in to MPS-HQ again (Connor, 2026-12-14).
create or replace function public.end_team_sessions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.sessions where user_id = old.user_id;
  return null;
end;
$$;
revoke all on function public.end_team_sessions() from public, anon, authenticated;
drop trigger if exists organization_members_role_signs_out on public.organization_members;
create trigger organization_members_role_signs_out after update of role on public.organization_members
  for each row when (new.role is distinct from old.role) execute function public.end_team_sessions();
drop trigger if exists organization_members_removed_signs_out on public.organization_members;
create trigger organization_members_removed_signs_out after delete on public.organization_members
  for each row execute function public.end_team_sessions();

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ MyHome v2 installed' as result,
  (select count(*) from pg_tables where schemaname = 'public' and tablename in ('myhome_modules', 'myhome_module_overrides', 'myhome_passcodes', 'myhome_sessions') and rowsecurity) as tables_with_rls,
  (select count(*) from pg_policies where schemaname = 'public' and tablename in ('myhome_modules', 'myhome_module_overrides', 'myhome_passcodes', 'myhome_sessions')) as policies,
  (select count(*) from pg_trigger where tgname in ('loans_myhome_lo_changed', 'organization_members_role_signs_out', 'organization_members_removed_signs_out')) as sign_out_triggers,
  has_table_privilege('auth.sessions', 'DELETE') as can_end_sessions,
  extensions.crypt('test', extensions.gen_salt('bf', 4)) like '$2%' as hashing_works,
  has_function_privilege('authenticated', 'public.myhome_view_for(uuid, uuid)', 'EXECUTE') as should_be_false;
