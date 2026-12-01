-- MPS HQ: signing in MyHome (Connor, 2026-11-30; docs/plans/myhome-signing.md).
--
--   sign_requests.show_in_myhome  this document also shows in the signer's MyHome (off by default)
--   sign_signers.signed_via       how they signed: their private link, or MyHome; locked once signed
-- The signing steps (20270313) record which way and check the switch again.
-- Private links work as before. Nothing is sent. Run after 20270313. Safe to
-- re-run. Ends with a confirmation row.

alter table public.sign_requests add column if not exists show_in_myhome boolean not null default false;
alter table public.sign_signers add column if not exists signed_via text;
-- Everything signed before this was signed through its private link.
update public.sign_signers set signed_via = 'link' where signed_at is not null and signed_via is null;
alter table public.sign_signers drop constraint if exists sign_signers_via;
alter table public.sign_signers add constraint sign_signers_via check ((signed_via is null or signed_via in ('link', 'myhome')) and (signed_at is null or signed_via is not null));
grant select (signed_via) on public.sign_signers to authenticated;

alter table public.sign_events drop constraint if exists sign_events_kind_check;
alter table public.sign_events add constraint sign_events_kind_check check (kind in ('created', 'new_link', 'email_ok', 'email_wrong', 'locked', 'opened', 'consented', 'signed', 'declined', 'completed', 'downloaded', 'voided', 'myhome_on', 'myhome_off'));

-- What can't change: 20270313's rules, with the two new columns.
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
    (new.status, new.closed_at, new.signed_path, new.signed_sha256, new.show_in_myhome) is distinct from (old.status, old.closed_at, old.signed_path, old.signed_sha256, old.show_in_myhome)
    or (new.condition_id is distinct from old.condition_id and new.condition_id is not null)
    or (new.document_id is distinct from old.document_id and new.document_id is not null)
    or (new.created_by is distinct from old.created_by and new.created_by is not null)
  ) then
    raise exception 'This signing request is finished and can''t be changed.';
  end if;
  return new;
end;
$$;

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
    (new.name, new.email, new.first_viewed_at, new.consented_at, new.consent_version, new.signed_at, new.signature_png, new.initials_png, new.signature_how, new.ip, new.user_agent, new.declined_at, new.decline_reason, new.signed_via)
    is distinct from
    (old.name, old.email, old.first_viewed_at, old.consented_at, old.consent_version, old.signed_at, old.signature_png, old.initials_png, old.signature_how, old.ip, old.user_agent, old.declined_at, old.decline_reason, old.signed_via)
  ) then
    raise exception 'What someone signed can''t be changed.';
  end if;
  return new;
end;
$$;

-- A new request carries the switch.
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
  insert into public.sign_requests (id, organization_id, loan_id, condition_id, title, kind, document_kind, source_path, source_sha256, pages, created_by, show_in_myhome)
  values (v_id, v_org, v_loan, v_condition, trim(p ->> 'title'), p ->> 'kind', (p ->> 'documentKind')::public.document_kind, p ->> 'sourcePath', p ->> 'sourceSha256', (p ->> 'pages')::smallint, (p ->> 'createdBy')::uuid, coalesce((p ->> 'showInMyhome')::boolean, false));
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

-- Signing and declining say which way they came in.
drop function if exists public.sign_submit(uuid, text, text, text, text, text, text);
create or replace function public.sign_submit(p_signer uuid, p_signature text, p_initials text, p_how text, p_consent text, p_ip text, p_ua text, p_via text default 'link')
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
  if p_via = 'myhome' and (not r.show_in_myhome or s.contact_id is null) then
    raise exception 'This document is no longer in MyHome.';
  end if;
  if s.consented_at is null or s.consent_version is distinct from p_consent then
    raise exception 'Please agree to sign electronically first.';
  end if;
  if p_initials is null and exists (select 1 from public.sign_fields f where f.signer_id = s.id and f.kind = 'initials') then
    raise exception 'Please add your initials.';
  end if;
  update public.sign_signers set signed_at = now(), signature_png = p_signature, initials_png = p_initials, signature_how = p_how, ip = left(p_ip, 60), user_agent = left(p_ua, 300), signed_via = p_via where id = s.id;
  insert into public.sign_events (organization_id, request_id, signer_id, kind, detail, ip, user_agent)
  values (r.organization_id, r.id, s.id, 'signed', jsonb_build_object('name', s.name, 'how', p_how, 'via', p_via, 'sha256', r.source_sha256), left(p_ip, 60), left(p_ua, 300));
  select not exists (select 1 from public.sign_signers g where g.request_id = r.id and g.signed_at is null) into v_done;
  if not v_done then
    select assigned_lo_id into v_lo from public.loans where id = r.loan_id;
    perform public.notify_user(r.organization_id, v_lo, 'portal_upload', s.name || ' signed ' || r.title, null, '/loans/' || r.loan_id::text || '?tab=documents', s.id);
  end if;
  return v_done;
end;
$$;

drop function if exists public.sign_decline(uuid, text, text, text);
create or replace function public.sign_decline(p_signer uuid, p_reason text, p_ip text, p_ua text, p_via text default 'link')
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
  if p_via = 'myhome' and (not r.show_in_myhome or s.contact_id is null) then
    raise exception 'This document is no longer in MyHome.';
  end if;
  update public.sign_signers set declined_at = now(), decline_reason = nullif(left(trim(p_reason), 500), ''), ip = left(p_ip, 60), user_agent = left(p_ua, 300) where id = s.id;
  update public.sign_requests set status = 'declined', closed_at = now() where id = r.id;
  insert into public.sign_events (organization_id, request_id, signer_id, kind, detail, ip, user_agent)
  values (r.organization_id, r.id, s.id, 'declined', jsonb_build_object('name', s.name, 'via', p_via, 'reason', left(trim(p_reason), 500)), left(p_ip, 60), left(p_ua, 300));
  select assigned_lo_id into v_lo from public.loans where id = r.loan_id;
  perform public.notify_user(r.organization_id, v_lo, 'portal_upload', s.name || ' declined to sign ' || r.title, nullif(trim(p_reason), ''), '/loans/' || r.loan_id::text || '?tab=documents', s.id);
end;
$$;

-- Turns the switch on or off while it's still out for signature.
create or replace function public.sign_show_in_myhome(p_request uuid, p_on boolean, p_by text)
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
  if r.show_in_myhome = p_on then
    return;
  end if;
  update public.sign_requests set show_in_myhome = p_on where id = r.id;
  insert into public.sign_events (organization_id, request_id, kind, detail)
  values (r.organization_id, r.id, case when p_on then 'myhome_on' else 'myhome_off' end, jsonb_build_object('by', p_by));
end;
$$;

revoke all on function public.guard_sign_request(), public.guard_sign_signer(), public.create_sign_request(jsonb), public.sign_submit(uuid, text, text, text, text, text, text, text),
  public.sign_decline(uuid, text, text, text, text), public.sign_show_in_myhome(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.create_sign_request(jsonb), public.sign_submit(uuid, text, text, text, text, text, text, text),
  public.sign_decline(uuid, text, text, text, text), public.sign_show_in_myhome(uuid, boolean, text) to service_role;

select
  'MPS HQ signing in MyHome installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('sign_requests', 'show_in_myhome'), ('sign_signers', 'signed_via'))) as columns,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('sign_submit', 'sign_decline', 'sign_show_in_myhome')) as functions,
  (select count(*) from public.sign_signers where signed_at is not null and signed_via is null) as signed_without_via,
  (select count(*) from public.sign_requests where show_in_myhome) as shown_in_myhome;
