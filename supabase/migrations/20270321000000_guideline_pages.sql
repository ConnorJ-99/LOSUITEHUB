-- MPS HQ: Scenario Desk step 1 (Connor, 2026-12-13; docs/plans/scenario-desk.md).
--
--   guideline_pages       each page of a lender PDF: its lines of text, where
--                         each line sits, and whether the words came from the
--                         PDF or from an AI reading of a scan
--   guideline_documents   what replaced it and when, and whether every page
--                         has been read
--   Deleting              a guide that was replaced, or that an approved
--                         matrix, a rule or a saved answer cites, can't be
--                         deleted (its PDF either), so old citations open.
--                         Deleting the whole lender still deletes everything.
--   Future dates          a guide uploaded before its effective date waits;
--                         an hourly timer puts it in use that day (Dallas) and
--                         marks the one it replaces superseded.
--
-- Nothing is dropped or deleted. Safe to re-run. Ends with a confirmation row.

-- ---------------------------------------------------------------------------
-- guideline_documents: versions and reading status
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'guideline_documents' and column_name = 'superseded_at') then
    alter table public.guideline_documents add column superseded_at timestamptz;
    -- First run only: one already marked superseded must not look like a guide
    -- waiting for its date. The real day wasn't recorded, so it gets today's.
    update public.guideline_documents
       set superseded_at = now()
     where not current and effective_date > (uploaded_at at time zone 'America/Chicago')::date;
  end if;
end $$;

alter table public.guideline_documents add column if not exists superseded_by uuid;
-- not_read: no pages saved yet; needs_scan: some pages are pictures the AI hasn't read; read: every page.
alter table public.guideline_documents add column if not exists read_status text not null default 'not_read';

do $$ begin
  alter table public.guideline_documents add constraint guideline_documents_read_status_check check (read_status in ('not_read', 'needs_scan', 'read'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.guideline_documents add constraint guideline_documents_superseded_by_fkey
    foreign key (superseded_by, organization_id) references public.guideline_documents (id, organization_id) on delete set null (superseded_by);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.guideline_documents add constraint guideline_documents_not_itself check (superseded_by is distinct from id);
exception when duplicate_object then null; end $$;

create index if not exists guideline_documents_superseded_by_idx on public.guideline_documents (superseded_by) where superseded_by is not null;

-- Keeps "current", "replaced by" and "when" agreeing with each other.
create or replace function public.guideline_document_versions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_lender uuid;
  v_current boolean;
begin
  if new.superseded_by is not null and new.superseded_by is distinct from old.superseded_by then
    select d.lender_id, d.current into v_lender, v_current from public.guideline_documents d where d.id = new.superseded_by;
    if v_lender is distinct from new.lender_id then
      raise exception 'A guide can only be replaced by one from the same lender.';
    end if;
    -- Replaced now when the new one is in use; otherwise it stays in use until the new one's date.
    if v_current then new.current := false; end if;
  end if;
  if old.current and not new.current then
    new.superseded_at := now();
  elsif new.current and not old.current then
    new.superseded_at := null;
    new.superseded_by := null;
  end if;
  return new;
end $$;

create or replace trigger guideline_documents_versions
  before update on public.guideline_documents
  for each row execute function public.guideline_document_versions();

-- A guide put in use retires the ones it replaces.
create or replace function public.guideline_document_in_use()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.guideline_documents set current = false where superseded_by = new.id and current;
  return null;
end $$;

create or replace trigger guideline_documents_in_use
  after update of current on public.guideline_documents
  for each row when (new.current and not old.current) execute function public.guideline_document_in_use();

-- Guides whose effective date has come. Returns how many were put in use.
create or replace function public.activate_due_guidelines()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  update public.guideline_documents
     set current = true
   where not current
     and superseded_at is null
     and effective_date > (uploaded_at at time zone 'America/Chicago')::date
     and effective_date <= (now() at time zone 'America/Chicago')::date;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.activate_due_guidelines() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Replaced or cited guides are kept
-- ---------------------------------------------------------------------------

create or replace function public.keep_cited_guidelines()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The whole lender is being deleted: its guides go with it.
  if not exists (select 1 from public.lenders l where l.id = old.lender_id) then return old; end if;
  if old.superseded_by is not null or old.superseded_at is not null then
    raise exception '"%" is an older version, kept so past answers can still open it.', old.title;
  end if;
  if exists (select 1 from public.matrix_versions v where v.source_document_id = old.id)
     or exists (select 1 from public.program_matrix_cells c where c.source_document_id = old.id)
     or exists (select 1 from public.program_rules r where r.source_document_id = old.id) then
    raise exception 'A matrix or rule on file cites "%", so it can''t be deleted. Mark it superseded instead.', old.title;
  end if;
  if old.storage_path is not null and exists (
    select 1 from public.assistant_messages m
     where m.organization_id = old.organization_id and m.kind = 'answer' and position(old.storage_path in m.data::text) > 0
  ) then
    raise exception 'A saved answer on a borrower''s file cites "%", so it can''t be deleted. Mark it superseded instead.', old.title;
  end if;
  return old;
end $$;
revoke all on function public.keep_cited_guidelines() from public, anon, authenticated;

create or replace trigger guideline_documents_keep_cited
  before delete on public.guideline_documents
  for each row execute function public.keep_cited_guidelines();

-- The PDF can only go once its guide is gone (the app deletes the guide first).
drop policy if exists "losuite admins delete guideline files" on storage.objects;
create policy "losuite admins delete guideline files" on storage.objects
  for delete to authenticated using (
    bucket_id = 'guideline-files'
    and public.has_org_role(public.guideline_file_org(name), array['owner', 'admin']::public.org_role[])
    and not exists (select 1 from public.guideline_documents d where d.storage_path = objects.name)
  );

-- ---------------------------------------------------------------------------
-- guideline_pages
-- ---------------------------------------------------------------------------

create table if not exists public.guideline_pages (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  document_id      uuid not null,
  page             integer not null check (page > 0),
  -- pdf: the PDF's own text; scan: a picture, read once by AI; blank: nothing
  -- on it; unread: a picture the AI hasn't read yet.
  source           text not null check (source in ('pdf', 'scan', 'blank', 'unread')),
  -- Lines in reading order, each [text, left, top, width, height], as fractions of the page from its top left.
  lines            jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  ai_run_id        uuid,
  created_at       timestamptz not null default now(),
  constraint guideline_pages_document_id_fkey
    foreign key (document_id, organization_id) references public.guideline_documents (id, organization_id) on delete cascade,
  constraint guideline_pages_ai_run_id_fkey
    foreign key (ai_run_id) references public.ai_runs (id) on delete set null,
  constraint guideline_pages_page_unique unique (document_id, page)
);

alter table public.guideline_pages enable row level security;
drop policy if exists "members see guideline pages" on public.guideline_pages;
create policy "members see guideline pages" on public.guideline_pages
  for select to authenticated using (public.is_org_member(organization_id));
drop policy if exists "admins add guideline pages" on public.guideline_pages;
create policy "admins add guideline pages" on public.guideline_pages
  for insert to authenticated with check (public.has_org_role(organization_id, array['owner', 'admin']::public.org_role[]));
drop policy if exists "admins edit guideline pages" on public.guideline_pages;
create policy "admins edit guideline pages" on public.guideline_pages
  for update to authenticated using (public.has_org_role(organization_id, array['owner', 'admin']::public.org_role[]))
  with check (public.has_org_role(organization_id, array['owner', 'admin']::public.org_role[]));
-- No delete rule: pages go only with their guide.
revoke all on public.guideline_pages from anon, authenticated;
grant select, insert, update on public.guideline_pages to authenticated;
grant all on public.guideline_pages to service_role;

-- ---------------------------------------------------------------------------
-- The timer: five past every hour
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;
select cron.unschedule('mpshq-guideline-dates') where exists (select 1 from cron.job where jobname = 'mpshq-guideline-dates');
select cron.schedule('mpshq-guideline-dates', '5 * * * *', 'select public.activate_due_guidelines()');

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ guideline pages installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'guideline_documents' and column_name in ('superseded_by', 'superseded_at', 'read_status')) as new_columns,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'guideline_pages') as page_policies,
  (select count(*) from cron.job where jobname = 'mpshq-guideline-dates') as timer,
  (select count(*) from public.guideline_documents) as guides_on_file,
  (select count(*) from public.guideline_documents where read_status = 'not_read' and storage_path is not null) as guides_to_reread;
