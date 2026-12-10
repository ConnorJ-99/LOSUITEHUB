-- MPS HQ: leads and closed clients go into Zuop, the CRM (Connor, 2026-12-10).
-- Safe to run more than once. Ends with a confirmation row.
--
-- What it does:
-- 1. Each person gets their Zuop link: contacts.zuop_lead_id (set only by the
--    zuop Edge Function), when they were sent as a lead (zuop_sent_at) and as a
--    past customer (zuop_customer_at), and the last problem (zuop_problem).
-- 2. When a new file starts for someone (their primary-borrower row on a file
--    made in the last hour, not Closed, Lost or Nurture), the database asks the
--    zuop function to add them to Zuop as a lead, quietly. Someone already
--    linked is skipped.
-- 3. When a file is marked Closed, every borrower on it goes to Zuop as a past
--    customer (or, when Zuop already has them, is marked won).
-- Uses the same Vault entries as the other timers (losuite_project_url,
-- ghl_webhook_secret, losuite_anon_key). Never blocks saving a file: a missing
-- entry or a failed request is written on the person as zuop_problem.
-- Deletes nothing.

alter table public.contacts add column if not exists zuop_lead_id text;
alter table public.contacts add column if not exists zuop_sent_at timestamptz;
alter table public.contacts add column if not exists zuop_customer_at timestamptz;
alter table public.contacts add column if not exists zuop_problem text;

-- Only the zuop function (service role, no signed-in user) and the SQL Editor set the link.
create or replace function public.guard_zuop_lead_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null
    and new.zuop_lead_id is distinct from (case when tg_op = 'UPDATE' then old.zuop_lead_id end) then
    raise exception 'A person''s Zuop link is set by MPS-HQ, not by hand.';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_zuop_lead_id() from public, anon, authenticated;

drop trigger if exists guard_zuop_lead_id on public.contacts;
create trigger guard_zuop_lead_id
  before insert or update of zuop_lead_id on public.contacts
  for each row execute function public.guard_zuop_lead_id();

-- Asks the zuop function to send one person. Never raises.
create or replace function public.zuop_queue(p_contact_id uuid, p_loan_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_key text;
  v_anon text;
begin
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'losuite_project_url' limit 1;
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'ghl_webhook_secret' limit 1;
    select decrypted_secret into v_anon from vault.decrypted_secrets where name = 'losuite_anon_key' limit 1;
    if coalesce(trim(v_url), '') = '' or coalesce(trim(v_key), '') = '' or coalesce(trim(v_anon), '') = '' then
      update public.contacts set zuop_problem = 'Not sent to Zuop: add losuite_project_url, ghl_webhook_secret and losuite_anon_key in Supabase Vault.' where id = p_contact_id;
      return;
    end if;
    perform net.http_post(
      url := rtrim(trim(v_url), '/') || '/functions/v1/zuop?key=' || trim(v_key),
      body := jsonb_build_object('task', 'push', 'contactId', p_contact_id, 'loanId', p_loan_id, 'kind', p_kind),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || trim(v_anon)),
      timeout_milliseconds := 30000
    );
  exception when others then
    update public.contacts set zuop_problem = left('Not sent to Zuop: ' || sqlerrm, 300) where id = p_contact_id;
  end;
end;
$$;

revoke all on function public.zuop_queue(uuid, uuid, text) from public, anon, authenticated;

-- A new lead: the primary borrower on a file that just started.
create or replace function public.zuop_new_lead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'primary'
    and exists (
      select 1 from public.loans l
      where l.id = new.loan_id
        and l.stage not in ('closed', 'lost', 'nurture')
        and l.created_at > now() - interval '1 hour'
    )
    and not exists (select 1 from public.contacts c where c.id = new.contact_id and c.zuop_lead_id is not null) then
    perform public.zuop_queue(new.contact_id, new.loan_id, 'lead');
  end if;
  return new;
end;
$$;

revoke all on function public.zuop_new_lead() from public, anon, authenticated;

drop trigger if exists zuop_new_lead on public.loan_borrowers;
create trigger zuop_new_lead
  after insert on public.loan_borrowers
  for each row execute function public.zuop_new_lead();

-- A closed loan: every borrower on it, as a past customer.
create or replace function public.zuop_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if new.stage = 'closed' and old.stage is distinct from 'closed' then
    for v_contact in select b.contact_id from public.loan_borrowers b where b.loan_id = new.id loop
      perform public.zuop_queue(v_contact, new.id, 'customer');
    end loop;
  end if;
  return new;
end;
$$;

revoke all on function public.zuop_closed() from public, anon, authenticated;

drop trigger if exists zuop_closed on public.loans;
create trigger zuop_closed
  after update of stage on public.loans
  for each row execute function public.zuop_closed();

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ Zuop CRM link installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'contacts' and column_name in ('zuop_lead_id', 'zuop_sent_at', 'zuop_customer_at', 'zuop_problem')) as columns,
  (select count(*) from pg_trigger where tgname in ('guard_zuop_lead_id', 'zuop_new_lead', 'zuop_closed')) as triggers,
  (select count(*) from vault.decrypted_secrets where name in ('losuite_project_url', 'ghl_webhook_secret', 'losuite_anon_key')) as vault_entries_found;
