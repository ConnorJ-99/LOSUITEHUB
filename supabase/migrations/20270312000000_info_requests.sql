-- MPS HQ: info requests (Connor, 2026-11-30; docs/plans/conditions-info-signing.md, Stage 2).
--
-- document_requests
--   ask          'upload' (as before) or 'info': the borrower types answers
--   questions    what's asked (info only; never changes once asked)
--   answers      { values, by, name }: only the Edge Functions write them
--   answered_at  when they came in
-- Questions can't ask for SSNs, card or routing numbers or passwords, or more
-- than the last 4 of an account, and nothing shaped like an SSN is saved.
-- Asking for info shows its condition in MyHome, also when it's for every
-- borrower. Nothing is sent, and nothing on the 1003 changes by itself.
-- Safe to re-run. Ends with a confirmation row.

alter table public.document_requests
  add column if not exists ask         text not null default 'upload',
  add column if not exists questions   jsonb,
  add column if not exists answers     jsonb,
  add column if not exists answered_at timestamptz;

create or replace function public.info_questions_ok(list jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  x jsonb;
  words text;
begin
  if list is null or jsonb_typeof(list) <> 'array' or jsonb_array_length(list) not between 1 and 20 then
    return false;
  end if;
  for x in select e from jsonb_array_elements(list) as t(e) loop
    if jsonb_typeof(x) <> 'object'
       or coalesce(x ->> 'id', '') !~ '^[a-z0-9_]{1,24}$'
       or length(trim(coalesce(x ->> 'label', ''))) not between 1 and 200
       or coalesce(x ->> 'type', '') not in ('text', 'money', 'date', 'yes_no', 'choice', 'phone', 'state', 'zip', 'last4') then
      return false;
    end if;
    words := (x ->> 'label') || ' ' || coalesce(x ->> 'options', '');
    if words ~* 'social\s*security\s*(number|no\M|#|card)|\mssn\M|\mitin\M|\mtax\s*id|\mpasswords?\M|\mpin\s*(number|code)|\mrouting\M|\mcard\s*number|\mcvv\M' then
      return false;
    end if;
    if words ~* '\m(account|acct)\.?\s*(number|no\M|#)' and x ->> 'type' <> 'last4' then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

alter table public.document_requests drop constraint if exists document_requests_ask_check;
alter table public.document_requests add constraint document_requests_ask_check check (
  (ask = 'upload' and questions is null and answers is null)
  or (ask = 'info' and public.info_questions_ok(questions))
);
alter table public.document_requests drop constraint if exists document_requests_answers_check;
alter table public.document_requests add constraint document_requests_answers_check check (
  (answers is null) = (answered_at is null)
  and (answers is null or (
    jsonb_typeof(answers) = 'object' and jsonb_typeof(answers -> 'values') = 'object'
    and length(answers::text) <= 60000
    and (answers ->> 'values') !~ '(^|[^0-9])[0-9]{3}-[0-9]{2}-[0-9]{4}([^0-9]|$)'
  ))
);

-- In the app nobody types a borrower's answers for them, and what was asked doesn't change.
create or replace function public.guard_info_request()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null and (new.answers is not null or new.answered_at is not null) then
      raise exception 'Only the borrower''s own page can save answers.';
    end if;
    return new;
  end if;
  if new.ask is distinct from old.ask or new.questions is distinct from old.questions then
    raise exception 'What was asked can''t be changed. Remove it and ask again.';
  end if;
  if auth.uid() is not null and (new.answers is distinct from old.answers or new.answered_at is distinct from old.answered_at) then
    raise exception 'Only the borrower''s own page can save answers.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_info_request() from public, anon, authenticated;
drop trigger if exists document_requests_guard_info on public.document_requests;
create trigger document_requests_guard_info before insert or update on public.document_requests
  for each row execute function public.guard_info_request();

-- ---------------------------------------------------------------------------
-- Asking shows the condition (20270311, plus: an info request for everyone)
-- ---------------------------------------------------------------------------

create or replace function public.request_shows_condition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.contact_id is not null and new.contact_id is null then
      -- Its person was deleted: hide it rather than show it to everyone.
      if not exists (select 1 from public.contacts c where c.id = old.contact_id) then
        update public.loan_conditions set show_in_myhome = false where id = new.condition_id and show_in_myhome;
      end if;
      return null;
    end if;
    if new.link_id is not distinct from old.link_id and new.condition_id is not distinct from old.condition_id then
      return null;
    end if;
    -- Its link or condition was deleted, nothing was asked.
    if new.link_id is null and new.condition_id is not distinct from old.condition_id then
      return null;
    end if;
  end if;
  if new.condition_id is null or new.status::text = 'waived' or (new.contact_id is null and new.ask <> 'info') then
    return null;
  end if;
  update public.loan_conditions set show_in_myhome = true where id = new.condition_id and not show_in_myhome;
  -- What was asked for replaces the waiting item made from the condition's words.
  if new.rule_key <> 'condition_' || new.condition_id::text then
    perform public.drop_untouched_condition_item(new.condition_id);
  end if;
  return null;
end;
$$;
revoke all on function public.request_shows_condition() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The loan officer's notice says "answered", with who answered
-- ---------------------------------------------------------------------------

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
  if auth.uid() is not null or new.status <> 'received' or old.status = 'received' then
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

select
  'MPS HQ info requests installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'document_requests' and column_name in ('ask', 'questions', 'answers', 'answered_at')) as columns_added,
  (select count(*) from pg_trigger where tgname = 'document_requests_guard_info') as guard,
  (select count(*) from public.document_requests where ask = 'info') as info_requests;
