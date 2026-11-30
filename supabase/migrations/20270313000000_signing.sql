-- MPS HQ: signing documents (Connor, 2026-11-30; docs/plans/conditions-info-signing.md, Stage 3).
--
--   sign_requests  one document out for signature: its frozen copy and
--                  fingerprint, where it stands, and the signed PDF's
--   sign_signers   each person: name, email, their own link (only its hash is
--                  kept), and what they did
--   sign_fields    the boxes on the pages, one signer each
--   sign_events    everything that happened; never changed or deleted
-- Only the `sign` Edge Function (service role) writes any of them. People who
-- can see the file read them, without the link hashes, sessions or signature
-- images. A completed, declined or turned-off request, and what a signer
-- signed, can't be changed. Deleting the whole file deletes them.
-- The frozen and signed PDFs are in a private bucket (sign-files) that no
-- login can read, add to or delete from; a copy of the signed PDF goes to the
-- file's Documents. Nothing is sent. Safe to re-run. Ends with a confirmation row.

create table if not exists public.sign_requests (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  loan_id         uuid not null,
  condition_id    uuid,
  title           text not null check (length(trim(title)) between 1 and 150),
  kind            text not null check (kind in ('upload', 'letter')),
  document_kind   public.document_kind not null default 'other',
  source_path     text not null,
  source_sha256   text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  pages           smallint not null check (pages between 1 and 30),
  status          text not null default 'sent' check (status in ('sent', 'completed', 'declined', 'voided')),
  created_by      uuid,
  created_at      timestamptz not null default now(),
  finishing_at    timestamptz,
  closed_at       timestamptz,
  signed_path     text,
  signed_sha256   text check (signed_sha256 ~ '^[0-9a-f]{64}$'),
  document_id     uuid,
  constraint sign_requests_completed check (status <> 'completed' or (closed_at is not null and signed_path is not null and signed_sha256 is not null)),
  constraint sign_requests_loan_id_fkey foreign key (loan_id, organization_id) references public.loans (id, organization_id) on delete cascade,
  constraint sign_requests_condition_id_fkey foreign key (condition_id) references public.loan_conditions (id) on delete set null,
  constraint sign_requests_document_id_fkey foreign key (document_id) references public.loan_documents (id) on delete set null,
  constraint sign_requests_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null
);
create index if not exists sign_requests_loan_idx on public.sign_requests (loan_id, created_at desc);

create table if not exists public.sign_signers (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null,
  request_id         uuid not null,
  contact_id         uuid,
  position           smallint not null,
  name               text not null check (length(trim(name)) between 2 and 100),
  email              text not null check (email = lower(trim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  token_hash         text not null,
  expires_at         timestamptz not null,
  session_hash       text,
  session_expires_at timestamptz,
  first_viewed_at    timestamptz,
  consented_at       timestamptz,
  consent_version    text,
  signed_at          timestamptz,
  signature_png      text check (length(signature_png) <= 300000),
  initials_png       text check (length(initials_png) <= 300000),
  signature_how      text check (signature_how in ('drawn', 'typed')),
  ip                 text,
  user_agent         text,
  declined_at        timestamptz,
  decline_reason     text check (length(decline_reason) <= 500),
  constraint sign_signers_token_key unique (token_hash),
  constraint sign_signers_signed check (signed_at is null or (consented_at is not null and consent_version is not null and signature_png is not null and declined_at is null)),
  constraint sign_signers_organization_id_fkey foreign key (organization_id) references public.organizations (id) on delete cascade,
  constraint sign_signers_request_id_fkey foreign key (request_id) references public.sign_requests (id) on delete cascade,
  constraint sign_signers_contact_id_fkey foreign key (contact_id, organization_id) references public.contacts (id, organization_id) on delete set null (contact_id)
);
create index if not exists sign_signers_request_idx on public.sign_signers (request_id, position);

create table if not exists public.sign_fields (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  signer_id  uuid not null,
  kind       text not null check (kind in ('signature', 'initials', 'date', 'name')),
  page       smallint not null check (page between 1 and 30),
  -- Fractions of the page as it's shown, from the top left.
  x          numeric(7, 5) not null check (x >= 0),
  y          numeric(7, 5) not null check (y >= 0),
  w          numeric(7, 5) not null check (w > 0),
  h          numeric(7, 5) not null check (h > 0),
  constraint sign_fields_on_page check (x + w <= 1.0001 and y + h <= 1.0001),
  constraint sign_fields_request_id_fkey foreign key (request_id) references public.sign_requests (id) on delete cascade,
  constraint sign_fields_signer_id_fkey foreign key (signer_id) references public.sign_signers (id) on delete cascade
);
create index if not exists sign_fields_request_idx on public.sign_fields (request_id);

create table if not exists public.sign_events (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  request_id      uuid not null,
  signer_id       uuid,
  kind            text not null check (kind in ('created', 'new_link', 'email_ok', 'email_wrong', 'locked', 'opened', 'consented', 'signed', 'declined', 'completed', 'downloaded', 'voided')),
  detail          jsonb not null default '{}'::jsonb,
  ip              text,
  user_agent      text,
  created_at      timestamptz not null default clock_timestamp(),
  constraint sign_events_organization_id_fkey foreign key (organization_id) references public.organizations (id) on delete cascade,
  constraint sign_events_request_id_fkey foreign key (request_id) references public.sign_requests (id) on delete cascade,
  constraint sign_events_signer_id_fkey foreign key (signer_id) references public.sign_signers (id) on delete cascade
);
create index if not exists sign_events_request_idx on public.sign_events (request_id, created_at);

-- ---------------------------------------------------------------------------
-- Who reads what: people on the file, never the hashes, sessions or images
-- ---------------------------------------------------------------------------

alter table public.sign_requests enable row level security;
alter table public.sign_signers enable row level security;
alter table public.sign_fields enable row level security;
alter table public.sign_events enable row level security;

revoke all on public.sign_requests, public.sign_signers, public.sign_fields, public.sign_events from anon, authenticated;
grant select on public.sign_requests, public.sign_fields, public.sign_events to authenticated;
grant select (id, organization_id, request_id, contact_id, position, name, email, expires_at, first_viewed_at, consented_at, consent_version, signed_at, signature_how, declined_at, decline_reason) on public.sign_signers to authenticated;
grant all on public.sign_requests, public.sign_signers, public.sign_fields, public.sign_events to service_role;

drop policy if exists "people on the file see sign requests" on public.sign_requests;
create policy "people on the file see sign requests" on public.sign_requests
  for select to authenticated using (public.can_see_loan(loan_id));
drop policy if exists "people on the file see signers" on public.sign_signers;
create policy "people on the file see signers" on public.sign_signers
  for select to authenticated using (exists (select 1 from public.sign_requests r where r.id = request_id and public.can_see_loan(r.loan_id)));
drop policy if exists "people on the file see sign fields" on public.sign_fields;
create policy "people on the file see sign fields" on public.sign_fields
  for select to authenticated using (exists (select 1 from public.sign_requests r where r.id = request_id and public.can_see_loan(r.loan_id)));
drop policy if exists "people on the file see sign events" on public.sign_events;
create policy "people on the file see sign events" on public.sign_events
  for select to authenticated using (exists (select 1 from public.sign_requests r where r.id = request_id and public.can_see_loan(r.loan_id)));

-- ---------------------------------------------------------------------------
-- What can't change (for anyone, the function included)
-- ---------------------------------------------------------------------------

create or replace function public.guard_sign_request()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() = 1 then
      raise exception 'A signing request is kept. Turn it off instead.';
    end if;
    return old;
  end if;
  if (new.organization_id, new.loan_id, new.title, new.kind, new.document_kind, new.source_path, new.source_sha256, new.pages, new.created_at)
     is distinct from (old.organization_id, old.loan_id, old.title, old.kind, old.document_kind, old.source_path, old.source_sha256, old.pages, old.created_at) then
    raise exception 'A document out for signature can''t be changed. Turn it off and send a new one.';
  end if;
  if old.status <> 'sent' and (
    (new.status, new.closed_at, new.signed_path, new.signed_sha256) is distinct from (old.status, old.closed_at, old.signed_path, old.signed_sha256)
    or (new.condition_id is distinct from old.condition_id and new.condition_id is not null)
    or (new.document_id is distinct from old.document_id and new.document_id is not null)
    or (new.created_by is distinct from old.created_by and new.created_by is not null)
  ) then
    raise exception 'This signing request is finished and can''t be changed.';
  end if;
  return new;
end;
$$;
drop trigger if exists sign_requests_guard on public.sign_requests;
create trigger sign_requests_guard before update or delete on public.sign_requests
  for each row execute function public.guard_sign_request();

create or replace function public.guard_sign_signer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() = 1 then
      raise exception 'A signer is kept. Turn the request off instead.';
    end if;
    return old;
  end if;
  if (new.organization_id, new.request_id, new.position) is distinct from (old.organization_id, old.request_id, old.position) then
    raise exception 'A signer can''t be moved.';
  end if;
  -- Once signed or declined: only their link's life and session change (to download their copy).
  if (old.signed_at is not null or old.declined_at is not null) and (
    (new.name, new.email, new.first_viewed_at, new.consented_at, new.consent_version, new.signed_at, new.signature_png, new.initials_png, new.signature_how, new.ip, new.user_agent, new.declined_at, new.decline_reason)
    is distinct from
    (old.name, old.email, old.first_viewed_at, old.consented_at, old.consent_version, old.signed_at, old.signature_png, old.initials_png, old.signature_how, old.ip, old.user_agent, old.declined_at, old.decline_reason)
  ) then
    raise exception 'What someone signed can''t be changed.';
  end if;
  return new;
end;
$$;
drop trigger if exists sign_signers_guard on public.sign_signers;
create trigger sign_signers_guard before update or delete on public.sign_signers
  for each row execute function public.guard_sign_signer();

create or replace function public.guard_sign_kept()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception 'The signing record can''t be changed.';
end;
$$;
drop trigger if exists sign_fields_kept on public.sign_fields;
create trigger sign_fields_kept before update or delete on public.sign_fields
  for each row execute function public.guard_sign_kept();
drop trigger if exists sign_events_kept on public.sign_events;
create trigger sign_events_kept before update or delete on public.sign_events
  for each row execute function public.guard_sign_kept();
revoke all on function public.guard_sign_request(), public.guard_sign_signer(), public.guard_sign_kept() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The function's steps, each all or nothing (service role only)
-- ---------------------------------------------------------------------------

-- One request with its signers and boxes. Each signer: name, email, contactId, tokenHash, fields[].
create or replace function public.create_sign_request(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_org uuid;
  v_loan uuid := (p ->> 'loanId')::uuid;
  v_condition uuid := (p ->> 'conditionId')::uuid;
  v_contact uuid;
  v_signer uuid;
  v_out jsonb := '[]'::jsonb;
  s jsonb;
  n smallint := 0;
begin
  select organization_id into v_org from public.loans where id = v_loan;
  if v_org is null then
    raise exception 'That file is not available.';
  end if;
  if v_condition is not null and not exists (select 1 from public.loan_conditions c where c.id = v_condition and c.loan_id = v_loan) then
    raise exception 'That condition is not on this file.';
  end if;
  insert into public.sign_requests (id, organization_id, loan_id, condition_id, title, kind, document_kind, source_path, source_sha256, pages, created_by)
  values (v_id, v_org, v_loan, v_condition, trim(p ->> 'title'), p ->> 'kind', (p ->> 'documentKind')::public.document_kind, p ->> 'sourcePath', p ->> 'sourceSha256', (p ->> 'pages')::smallint, (p ->> 'createdBy')::uuid);
  for s in select e from jsonb_array_elements(p -> 'signers') as t(e) loop
    n := n + 1;
    v_contact := (s ->> 'contactId')::uuid;
    if v_contact is not null and not exists (select 1 from public.loan_borrowers b where b.loan_id = v_loan and b.contact_id = v_contact) then
      raise exception 'Pick a borrower on this file.';
    end if;
    insert into public.sign_signers (organization_id, request_id, contact_id, position, name, email, token_hash, expires_at)
    values (v_org, v_id, v_contact, n, trim(s ->> 'name'), lower(trim(s ->> 'email')), s ->> 'tokenHash', now() + interval '14 days')
    returning id into v_signer;
    insert into public.sign_fields (request_id, signer_id, kind, page, x, y, w, h)
    select v_id, v_signer, f ->> 'kind', (f ->> 'page')::smallint, (f ->> 'x')::numeric, (f ->> 'y')::numeric, (f ->> 'w')::numeric, (f ->> 'h')::numeric
      from jsonb_array_elements(s -> 'fields') as t(f);
    v_out := v_out || to_jsonb(v_signer);
  end loop;
  if n = 0 or exists (select 1 from public.sign_signers g where g.request_id = v_id and not exists (select 1 from public.sign_fields f where f.signer_id = g.id and f.kind = 'signature')) then
    raise exception 'Everyone needs a place to sign.';
  end if;
  insert into public.sign_events (organization_id, request_id, kind, detail) values (v_org, v_id, 'created', jsonb_build_object('by', p ->> 'createdByName', 'sha256', p ->> 'sourceSha256', 'signers', n));
  if v_condition is not null then
    update public.loan_conditions set status = 'requested' where id = v_condition and status::text = 'outstanding';
  end if;
  return v_out;
end;
$$;

-- One person's signature. Returns true when everyone has signed.
create or replace function public.sign_submit(p_signer uuid, p_signature text, p_initials text, p_how text, p_consent text, p_ip text, p_ua text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.sign_requests;
  s public.sign_signers;
  v_done boolean;
  v_lo uuid;
begin
  select q.* into r from public.sign_requests q join public.sign_signers g on g.request_id = q.id where g.id = p_signer for update of q;
  select * into s from public.sign_signers where id = p_signer for update;
  if r.id is null or r.status <> 'sent' or s.declined_at is not null then
    raise exception 'This document is no longer out for signature.';
  end if;
  if s.signed_at is not null then
    raise exception 'You already signed this document.';
  end if;
  if s.consented_at is null or s.consent_version is distinct from p_consent then
    raise exception 'Please agree to sign electronically first.';
  end if;
  if p_initials is null and exists (select 1 from public.sign_fields f where f.signer_id = s.id and f.kind = 'initials') then
    raise exception 'Please add your initials.';
  end if;
  update public.sign_signers set signed_at = now(), signature_png = p_signature, initials_png = p_initials, signature_how = p_how, ip = left(p_ip, 60), user_agent = left(p_ua, 300) where id = s.id;
  insert into public.sign_events (organization_id, request_id, signer_id, kind, detail, ip, user_agent)
  values (r.organization_id, r.id, s.id, 'signed', jsonb_build_object('name', s.name, 'how', p_how, 'sha256', r.source_sha256), left(p_ip, 60), left(p_ua, 300));
  select not exists (select 1 from public.sign_signers g where g.request_id = r.id and g.signed_at is null) into v_done;
  if not v_done then
    select assigned_lo_id into v_lo from public.loans where id = r.loan_id;
    perform public.notify_user(r.organization_id, v_lo, 'portal_upload', s.name || ' signed ' || r.title, null, '/loans/' || r.loan_id::text || '?tab=documents', s.id);
  end if;
  return v_done;
end;
$$;

create or replace function public.sign_decline(p_signer uuid, p_reason text, p_ip text, p_ua text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.sign_requests;
  s public.sign_signers;
  v_lo uuid;
begin
  select q.* into r from public.sign_requests q join public.sign_signers g on g.request_id = q.id where g.id = p_signer for update of q;
  select * into s from public.sign_signers where id = p_signer for update;
  if r.id is null or r.status <> 'sent' or s.signed_at is not null or s.declined_at is not null then
    raise exception 'This document is no longer out for signature.';
  end if;
  update public.sign_signers set declined_at = now(), decline_reason = nullif(left(trim(p_reason), 500), ''), ip = left(p_ip, 60), user_agent = left(p_ua, 300) where id = s.id;
  update public.sign_requests set status = 'declined', closed_at = now() where id = r.id;
  insert into public.sign_events (organization_id, request_id, signer_id, kind, detail, ip, user_agent)
  values (r.organization_id, r.id, s.id, 'declined', jsonb_build_object('name', s.name, 'reason', left(trim(p_reason), 500)), left(p_ip, 60), left(p_ua, 300));
  select assigned_lo_id into v_lo from public.loans where id = r.loan_id;
  perform public.notify_user(r.organization_id, v_lo, 'portal_upload', s.name || ' declined to sign ' || r.title, nullif(trim(p_reason), ''), '/loans/' || r.loan_id::text || '?tab=documents', s.id);
end;
$$;

-- One caller at a time makes the signed PDF (a stuck one is taken over after 2 minutes).
create or replace function public.claim_sign_finish(p_request uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sign_requests r set finishing_at = now()
   where r.id = p_request and r.status = 'sent' and (r.finishing_at is null or r.finishing_at < now() - interval '2 minutes')
     and not exists (select 1 from public.sign_signers g where g.request_id = r.id and g.signed_at is null);
  return found;
end;
$$;

-- The signed PDF is stored: close it, list the copy in Documents, move the condition to Received.
create or replace function public.finish_sign_request(p_request uuid, p_signed_path text, p_sha text, p_copy_path text, p_file_name text, p_size integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.sign_requests;
  v_doc uuid;
  v_contact uuid;
  v_lo uuid;
begin
  select * into r from public.sign_requests where id = p_request for update;
  if r.id is null or r.status <> 'sent' or exists (select 1 from public.sign_signers g where g.request_id = r.id and g.signed_at is null) then
    raise exception 'This request can''t be finished.';
  end if;
  -- One borrower signed: it's theirs. Several: the file's.
  if (select count(distinct g.contact_id) = 1 and count(*) = count(g.contact_id) from public.sign_signers g where g.request_id = r.id) then
    select g.contact_id into v_contact from public.sign_signers g where g.request_id = r.id limit 1;
  end if;
  insert into public.loan_documents (organization_id, loan_id, contact_id, kind, file_name, storage_path, content_type, size_bytes, template_version)
  values (r.organization_id, r.loan_id, v_contact, r.document_kind, p_file_name, p_copy_path, 'application/pdf', p_size, 'signed v1')
  returning id into v_doc;
  -- The app made it: no need for the upload reader.
  delete from public.document_analyses where document_id = v_doc;
  update public.sign_requests set status = 'completed', closed_at = now(), signed_path = p_signed_path, signed_sha256 = p_sha, document_id = v_doc where id = r.id;
  update public.sign_signers set expires_at = greatest(expires_at, now() + interval '30 days') where request_id = r.id;
  insert into public.sign_events (organization_id, request_id, kind, detail) values (r.organization_id, r.id, 'completed', jsonb_build_object('sha256', p_sha));
  if r.condition_id is not null then
    update public.loan_conditions set status = 'received' where id = r.condition_id and status::text in ('outstanding', 'requested');
    -- MyHome stops asking for the same thing (no second notice).
    perform set_config('mps.signing', '1', true);
    update public.document_requests set status = 'received', received_at = now(), document_id = coalesce(document_id, v_doc)
     where condition_id = r.condition_id and rule_key = 'condition_' || r.condition_id::text and status::text in ('requested', 'rejected');
    perform set_config('mps.signing', '', true);
  end if;
  select assigned_lo_id into v_lo from public.loans where id = r.loan_id;
  perform public.notify_user(r.organization_id, v_lo, 'portal_upload', 'Everyone signed ' || r.title, null, '/loans/' || r.loan_id::text || '?tab=documents', r.id);
  return v_doc;
end;
$$;

-- A new link for someone who hasn't signed (also how a wrong name or email is fixed). The old link and session end.
create or replace function public.sign_new_link(p_signer uuid, p_name text, p_email text, p_hash text, p_by text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.sign_requests;
  s public.sign_signers;
begin
  select q.* into r from public.sign_requests q join public.sign_signers g on g.request_id = q.id where g.id = p_signer for update of q;
  select * into s from public.sign_signers where id = p_signer for update;
  if r.id is null or r.status <> 'sent' or s.signed_at is not null then
    raise exception 'This document is no longer out for their signature.';
  end if;
  update public.sign_signers
     set token_hash = p_hash, session_hash = null, session_expires_at = null, expires_at = now() + interval '14 days', name = trim(p_name), email = lower(trim(p_email)),
         -- Someone else now: what the last person did doesn't carry over.
         first_viewed_at = case when lower(trim(p_email)) = s.email and trim(p_name) = s.name then s.first_viewed_at end,
         consented_at = case when lower(trim(p_email)) = s.email and trim(p_name) = s.name then s.consented_at end,
         consent_version = case when lower(trim(p_email)) = s.email and trim(p_name) = s.name then s.consent_version end,
         contact_id = case when lower(trim(p_email)) = s.email then s.contact_id end
   where id = s.id;
  insert into public.sign_events (organization_id, request_id, signer_id, kind, detail)
  values (r.organization_id, r.id, s.id, 'new_link', jsonb_build_object('by', p_by, 'name', trim(p_name), 'email', lower(trim(p_email)), 'was', s.name || ' <' || s.email || '>'));
end;
$$;

create or replace function public.sign_void(p_request uuid, p_by text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.sign_requests;
begin
  select * into r from public.sign_requests where id = p_request for update;
  if r.id is null or r.status <> 'sent' then
    raise exception 'This document is no longer out for signature.';
  end if;
  if not exists (select 1 from public.sign_signers g where g.request_id = r.id and g.signed_at is null) then
    raise exception 'Everyone already signed this one.';
  end if;
  update public.sign_requests set status = 'voided', closed_at = now() where id = r.id;
  update public.sign_signers set session_hash = null, session_expires_at = null where request_id = r.id;
  insert into public.sign_events (organization_id, request_id, kind, detail) values (r.organization_id, r.id, 'voided', jsonb_build_object('by', p_by));
end;
$$;

revoke all on function public.create_sign_request(jsonb), public.sign_submit(uuid, text, text, text, text, text, text), public.sign_decline(uuid, text, text, text),
  public.claim_sign_finish(uuid), public.finish_sign_request(uuid, text, text, text, text, integer), public.sign_new_link(uuid, text, text, text, text), public.sign_void(uuid, text)
  from public, anon, authenticated;
grant execute on function public.create_sign_request(jsonb), public.sign_submit(uuid, text, text, text, text, text, text), public.sign_decline(uuid, text, text, text),
  public.claim_sign_finish(uuid), public.finish_sign_request(uuid, text, text, text, text, integer), public.sign_new_link(uuid, text, text, text, text), public.sign_void(uuid, text)
  to service_role;

-- The upload notice (20270312), left out while a signed document marks its item received.
create or replace function public.document_request_uploaded()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lo uuid;
  v_name text;
begin
  if auth.uid() is not null or new.status <> 'received' or old.status = 'received' or coalesce(current_setting('mps.signing', true), '') = '1' then
    return new;
  end if;
  select assigned_lo_id into v_lo from public.loans where id = new.loan_id;
  if new.ask = 'info' then
    v_name := nullif(trim(new.answers ->> 'name'), '');
  else
    select trim(c.first_name || ' ' || coalesce(c.last_name, '')) into v_name from public.contacts c where c.id = new.contact_id;
  end if;
  perform public.notify_user(new.organization_id, v_lo, 'portal_upload',
    coalesce(v_name, 'A borrower') || case when new.ask = 'info' then ' answered ' else ' uploaded ' end || new.label,
    null, '/loans/' || new.loan_id::text || '?tab=documents', new.id);
  return new;
end;
$$;
revoke all on function public.document_request_uploaded() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The private bucket: no policies, so only the function reaches it
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sign-files', 'sign-files', false, 15728640, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

select
  'MPS HQ signing installed' as result,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('sign_requests', 'sign_signers', 'sign_fields', 'sign_events')) as tables,
  (select count(*) from pg_policies where schemaname = 'public' and tablename like 'sign\_%') as policies,
  (select count(*) from pg_trigger where tgname in ('sign_requests_guard', 'sign_signers_guard', 'sign_fields_kept', 'sign_events_kept')) as triggers,
  (select count(*) from storage.buckets where id = 'sign-files' and not public) as private_bucket;
