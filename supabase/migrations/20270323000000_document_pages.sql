-- MPS HQ: each document's text, saved once (Connor, 2026-12-13, step 7).
--
--   document_pages   one row per page of a borrower's document: its lines of
--                    text, where each one sits, and whether the words came
--                    from the PDF itself or from one AI reading of a scan.
--
-- The income reader and the contract reader work from this text and never
-- send the PDF to the AI. The app saves a page once; nobody can change or
-- remove it afterwards (it goes only with its document). Only the assistant
-- function fills in a scanned page. A line with a Social Security number in it
-- is refused.
--
-- The background timer (mpshq-document-analysis) now reads only documents
-- whose text is saved, so it never sends a whole PDF either.
--
-- Nothing is dropped or deleted. Safe to run more than once. Ends with a
-- confirmation row ("MPS HQ document pages installed").

create table if not exists public.document_pages (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  loan_id          uuid not null,
  document_id      uuid not null,
  page             integer not null check (page between 1 and 5000),
  -- pdf: the PDF's own text; scan: a picture, copied out once by AI; blank:
  -- nothing on it; unread: a picture the AI hasn't read yet.
  source           text not null check (source in ('pdf', 'scan', 'blank', 'unread')),
  -- Lines in reading order, each [text, left, top, width, height], as fractions of the page from its top left.
  lines            jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  ai_run_id        uuid,
  created_at       timestamptz not null default now(),
  constraint document_pages_loan_id_fkey
    foreign key (loan_id, organization_id) references public.loans (id, organization_id) on delete cascade,
  constraint document_pages_document_id_fkey
    foreign key (document_id) references public.loan_documents (id) on delete cascade,
  constraint document_pages_ai_run_id_fkey
    foreign key (ai_run_id) references public.ai_runs (id) on delete set null,
  constraint document_pages_page_unique unique (document_id, page),
  constraint document_pages_no_ssn check (lines::text !~ '(^|[^0-9-])[0-9]{3}-[0-9]{2}-[0-9]{4}([^0-9-]|$)')
);

create index if not exists document_pages_loan_idx on public.document_pages (loan_id);
create index if not exists document_pages_ai_run_idx on public.document_pages (ai_run_id) where ai_run_id is not null;

-- A page belongs to its document's file, whatever was sent.
create or replace function public.document_page_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  select d.organization_id, d.loan_id into new.organization_id, new.loan_id
  from public.loan_documents d where d.id = new.document_id;
  if new.loan_id is null then
    raise exception 'That document was not found.';
  end if;
  return new;
end $$;

create or replace trigger document_pages_owner
  before insert on public.document_pages
  for each row execute function public.document_page_owner();

alter table public.document_pages enable row level security;
drop policy if exists "people on the file see document pages" on public.document_pages;
create policy "people on the file see document pages" on public.document_pages
  for select to authenticated using (public.can_see_loan(loan_id));
-- The app saves what the PDF itself says; only the function adds what the AI read.
drop policy if exists "people on the file save document pages" on public.document_pages;
create policy "people on the file save document pages" on public.document_pages
  for insert to authenticated with check (public.can_see_loan(loan_id) and source <> 'scan' and ai_run_id is null);
revoke all on public.document_pages from anon, authenticated;
grant select, insert on public.document_pages to authenticated;
grant all on public.document_pages to service_role;

-- ---------------------------------------------------------------------------
-- The timer reads only documents whose text is saved
-- ---------------------------------------------------------------------------

-- Every page is in. Two minutes' wait, so a person pressing Analyze goes first.
create or replace function public.document_text_ready(p_document uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(bool_and(p.source <> 'unread') and max(p.created_at) < now() - interval '2 minutes', false)
  from public.document_pages p where p.document_id = p_document
$$;
revoke all on function public.document_text_ready(uuid) from public, anon, authenticated;
grant execute on function public.document_text_ready(uuid) to service_role;

-- As in 20270118000000_document_analyses.sql, plus document_text_ready.
create or replace function public.claim_document_analyses(p_limit integer default 3)
returns setof public.document_analyses
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.document_analyses set status = 'queued', next_try_at = now()
  where status = 'analyzing' and started_at < now() - interval '10 minutes';
  return query
  update public.document_analyses a
  set status = 'analyzing', attempts = a.attempts + 1, started_at = now(), last_error = null
  where a.id in (
    select q.id from public.document_analyses q
    where q.status = 'queued' and q.next_try_at <= now() and public.document_text_ready(q.document_id)
    order by q.next_try_at
    limit greatest(1, least(p_limit, 10))
    for update skip locked
  )
  returning a.*;
end;
$$;
revoke all on function public.claim_document_analyses(integer) from public, anon, authenticated;
grant execute on function public.claim_document_analyses(integer) to service_role;

create or replace function public.scheduled_document_analysis()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_key text;
  v_anon text;
  v_request bigint;
begin
  if not exists (
    select 1 from public.document_analyses a
    where (a.status = 'queued' and a.next_try_at <= now() and public.document_text_ready(a.document_id))
       or (a.status = 'analyzing' and a.started_at < now() - interval '10 minutes')
  ) then
    return 'Nothing due.';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'losuite_project_url' limit 1;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'ghl_webhook_secret' limit 1;
  select decrypted_secret into v_anon from vault.decrypted_secrets where name = 'losuite_anon_key' limit 1;
  if coalesce(trim(v_url), '') = '' or coalesce(trim(v_key), '') = '' or coalesce(trim(v_anon), '') = '' then
    return 'Skipped: add losuite_project_url, ghl_webhook_secret and losuite_anon_key in Supabase Vault first.';
  end if;
  select net.http_post(
    url := rtrim(trim(v_url), '/') || '/functions/v1/assistant?key=' || trim(v_key),
    body := jsonb_build_object('task', 'document_read_due'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || trim(v_anon)),
    timeout_milliseconds := 120000
  ) into v_request;
  return 'Asked the assistant to read what''s due (request ' || v_request || ').';
end;
$$;
revoke all on function public.scheduled_document_analysis() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ document pages installed' as result,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'document_pages') as pages_table,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'document_pages') as page_policies,
  (select count(*) from pg_constraint where conname = 'document_pages_no_ssn') as ssn_guard,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('document_text_ready', 'claim_document_analyses', 'scheduled_document_analysis')) as timer_functions,
  (select count(*) from public.loan_documents) as documents_on_file;
