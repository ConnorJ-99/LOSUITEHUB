-- MPS HQ: borrowers make their own MyHome account before the application
-- (Connor, 2026-12-10). Safe to run again.
--
-- /apply now starts with "Create your account" (name, email, phone, password).
-- No email check (MPS-HQ sends nothing), so a self-made account is kept small:
--   * it's made only when the application starts a brand-new person (an email
--     or phone that matches someone already here gets no account; Connor sends
--     that person their MyHome sign-in as before);
--   * until Connor links it ("Link all their files" on the file), it sees only
--     the file its application started (limited_to_loan_id), never a later file
--     that lands on the same person because someone typed their email.
-- The apply and myhome Edge Functions make and read these; logins only read.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

alter table public.borrower_accounts add column if not exists self_made boolean not null default false;
alter table public.borrower_accounts add column if not exists limited_to_loan_id uuid;
alter table public.borrower_accounts add column if not exists linked_at timestamptz;
alter table public.borrower_accounts add column if not exists linked_by uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'borrower_accounts_limited_to_loan_fkey') then
    alter table public.borrower_accounts add constraint borrower_accounts_limited_to_loan_fkey
      foreign key (limited_to_loan_id, organization_id) references public.loans (id, organization_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'borrower_accounts_linked_by_fkey') then
    alter table public.borrower_accounts add constraint borrower_accounts_linked_by_fkey
      foreign key (linked_by) references public.profiles (id) on delete set null;
  end if;
end;
$$;

create index if not exists borrower_accounts_limited_to_loan_idx on public.borrower_accounts (limited_to_loan_id);

-- Logins read the new columns too (the code and link token stay hidden).
grant select (self_made, limited_to_loan_id, linked_at, linked_by) on public.borrower_accounts to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Events: a self-made account, and Connor linking it
-- ---------------------------------------------------------------------------

alter table public.myhome_events drop constraint if exists myhome_events_kind_check;
alter table public.myhome_events add constraint myhome_events_kind_check check (kind in (
  'invited', 'new_code', 'turned_off', 'code_sent', 'code_wrong', 'code_refused', 'signed_in', 'opened',
  'upload', 'pdf', 'home_request', 'numbers_updated',
  'recheck_requested', 'value_check_requested', 'refi_check_requested', 'equity_check_requested', 'start_new', 'start_new_requested',
  'self_signup', 'linked'));

-- ---------------------------------------------------------------------------
-- 3. Link all their files (whoever can see the person)
-- ---------------------------------------------------------------------------

create or replace function public.link_myhome_account(p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.borrower_accounts;
begin
  select * into a from public.borrower_accounts where id = p_account_id;
  if a.id is null or not public.can_see_contact(a.contact_id) or not public.is_org_member(a.organization_id) then
    raise exception 'That person isn''t on a file you can see.';
  end if;
  if not a.self_made or a.linked_at is not null then
    return;
  end if;
  update public.borrower_accounts set linked_at = now(), linked_by = auth.uid() where id = a.id;
  insert into public.myhome_events (organization_id, account_id, contact_id, kind, created_by)
  values (a.organization_id, a.id, a.contact_id, 'linked', auth.uid());
end;
$$;

revoke all on function public.link_myhome_account(uuid) from public, anon;
grant execute on function public.link_myhome_account(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ MyHome self sign-up installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'borrower_accounts' and column_name in ('self_made', 'limited_to_loan_id', 'linked_at', 'linked_by')) as columns,
  (select count(*) from pg_constraint where conname in ('borrower_accounts_limited_to_loan_fkey', 'borrower_accounts_linked_by_fkey')) as foreign_keys,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'link_myhome_account') as functions;
