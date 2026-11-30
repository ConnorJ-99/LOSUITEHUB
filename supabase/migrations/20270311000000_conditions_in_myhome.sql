-- MPS HQ: conditions in MyHome (Connor, 2026-11-30; docs/plans/conditions-info-signing.md, Stage 1).
--
-- loan_conditions
--   show_in_myhome  off until someone switches it on. Conditions a document
--                   was already asked for under start on: those show today.
--   borrower_label  the words the borrower sees (blank = the condition's own)
--   contact_id      who it's for; null = every borrower on the file (one
--                   upload completes it)
-- Switching a borrower condition on makes its upload item (rule_key
-- condition_<id>) unless a document is already asked for under it. Switching
-- it off hides it, and removes the item if nothing came in. Title, realtor,
-- processor and appraisal conditions can't be switched on; asking a borrower
-- for a document under one still shows it to that borrower, as before.
-- Nothing is sent. Safe to re-run. Ends with a confirmation row.

-- The column and the one-time start, together: a re-run never turns one back on.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'loan_conditions' and column_name = 'show_in_myhome') then
    alter table public.loan_conditions add column show_in_myhome boolean not null default false;
    update public.loan_conditions c set show_in_myhome = true
     where exists (select 1 from public.document_requests r where r.condition_id = c.id and r.contact_id is not null and r.status::text <> 'waived');
  end if;
end $$;

alter table public.loan_conditions
  add column if not exists borrower_label text,
  add column if not exists contact_id     uuid;
alter table public.loan_conditions drop constraint if exists loan_conditions_borrower_label_check;
alter table public.loan_conditions add constraint loan_conditions_borrower_label_check check (length(borrower_label) <= 500);
alter table public.loan_conditions drop constraint if exists loan_conditions_contact_id_fkey;
alter table public.loan_conditions add constraint loan_conditions_contact_id_fkey
  foreign key (contact_id, organization_id) references public.contacts (id, organization_id) on delete set null (contact_id);

-- ---------------------------------------------------------------------------
-- What may be switched on, and for whom
-- ---------------------------------------------------------------------------

create or replace function public.guard_condition_in_myhome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Its person was deleted: hide it rather than show it to everyone.
    if old.contact_id is not null and new.contact_id is null and pg_trigger_depth() > 1 then
      new.show_in_myhome := false;
    end if;
    if old.party::text = 'borrower' and new.party::text <> 'borrower' then
      new.show_in_myhome := false;
    end if;
  end if;
  -- Depth 1 = a person's own change; asking for a document (a trigger) may switch on any condition.
  if new.show_in_myhome and new.party::text <> 'borrower' and pg_trigger_depth() = 1 then
    if tg_op = 'INSERT' then
      raise exception 'Only conditions on the borrower can show in MyHome.';
    elsif not old.show_in_myhome then
      raise exception 'Only conditions on the borrower can show in MyHome.';
    end if;
  end if;
  if new.contact_id is not null
     and not exists (select 1 from public.loan_borrowers b where b.loan_id = new.loan_id and b.contact_id = new.contact_id) then
    if tg_op = 'INSERT' then
      raise exception 'Pick a borrower on this file.';
    elsif new.contact_id is distinct from old.contact_id then
      raise exception 'Pick a borrower on this file.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_condition_in_myhome() from public, anon, authenticated;
drop trigger if exists loan_conditions_guard_myhome on public.loan_conditions;
create trigger loan_conditions_guard_myhome before insert or update on public.loan_conditions
  for each row execute function public.guard_condition_in_myhome();

-- Removes the item made for a condition when nothing came in and no link has it.
create or replace function public.drop_untouched_condition_item(cond uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.document_requests r
   where r.condition_id = cond and r.rule_key = 'condition_' || cond::text
     and r.status::text = 'requested' and r.link_id is null
     and not exists (select 1 from public.loan_documents d where d.document_request_id = r.id)
$$;
revoke all on function public.drop_untouched_condition_item(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The upload item follows the condition
-- ---------------------------------------------------------------------------

create or replace function public.sync_condition_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item_key text := 'condition_' || new.id::text;
  words text := coalesce(nullif(trim(new.borrower_label), ''), trim(new.body));
  how text;
  doc_kind public.document_kind;
  turned_on boolean := new.show_in_myhome;
begin
  if not new.show_in_myhome then
    perform public.drop_untouched_condition_item(new.id);
    return null;
  end if;
  if tg_op = 'UPDATE' then
    turned_on := not old.show_in_myhome;
  end if;
  if turned_on
     and new.party::text = 'borrower'
     and exists (select 1 from public.loans l where l.id = new.loan_id and l.stage::text <> 'closed')
     and not exists (select 1 from public.document_requests r where r.condition_id = new.id and r.status::text <> 'waived') then
    -- Added from the document catalog (cat_<key>:<who>): its instructions and document type.
    if new.source_key like 'cat\_%' then
      select nullif(trim(k.instructions), ''), k.kind into how, doc_kind
        from public.document_catalog k
       where k.organization_id = new.organization_id and k.key = regexp_replace(substr(new.source_key, 5), ':[^:]*$', '')
       limit 1;
    end if;
    -- It was waived before: ask again. Otherwise make it.
    update public.document_requests r set status = 'requested', received_at = null, reviewed_at = null
     where r.condition_id = new.id and r.rule_key = item_key;
    if not found then
      insert into public.document_requests (organization_id, loan_id, contact_id, rule_key, label, instructions, kind, due_on, condition_id)
      values (new.organization_id, new.loan_id, new.contact_id, item_key, words, how, coalesce(doc_kind, 'other'::public.document_kind), new.due_on, new.id);
    end if;
  end if;
  -- Wording, due date and person, while it's still waiting (or sent back).
  update public.document_requests r set label = words, due_on = new.due_on,
         contact_id = case when r.link_id is null and r.status::text = 'requested' then new.contact_id else r.contact_id end
   where r.condition_id = new.id and r.rule_key = item_key and r.status::text in ('requested', 'rejected') and r.link_id is null;
  return null;
end;
$$;
revoke all on function public.sync_condition_item() from public, anon, authenticated;
drop trigger if exists loan_conditions_sync_item on public.loan_conditions;
-- Every update, not a list of columns: the guard above can switch it off during any of them.
create trigger loan_conditions_sync_item after insert or update on public.loan_conditions
  for each row execute function public.sync_condition_item();

-- Removing a condition removes its waiting item.
create or replace function public.condition_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.drop_untouched_condition_item(old.id);
  return old;
end;
$$;
revoke all on function public.condition_removed() from public, anon, authenticated;
drop trigger if exists loan_conditions_removed on public.loan_conditions;
create trigger loan_conditions_removed before delete on public.loan_conditions
  for each row execute function public.condition_removed();

-- ---------------------------------------------------------------------------
-- Asking a borrower for a document shows its condition, as before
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
  if new.contact_id is null or new.condition_id is null or new.status::text = 'waived' then
    return null;
  end if;
  update public.loan_conditions set show_in_myhome = true where id = new.condition_id and not show_in_myhome;
  -- A specific document replaces the waiting item made from the condition's words.
  if new.rule_key <> 'condition_' || new.condition_id::text then
    perform public.drop_untouched_condition_item(new.condition_id);
  end if;
  return null;
end;
$$;
revoke all on function public.request_shows_condition() from public, anon, authenticated;
drop trigger if exists document_requests_shows_condition on public.document_requests;
create trigger document_requests_shows_condition after insert or update of contact_id, condition_id, link_id on public.document_requests
  for each row execute function public.request_shows_condition();

-- "Stop asking" on the last item switches the condition off.
create or replace function public.request_removed_hides_condition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.condition_id is not null and pg_trigger_depth() = 1
     and not exists (select 1 from public.document_requests r where r.condition_id = old.condition_id) then
    update public.loan_conditions set show_in_myhome = false where id = old.condition_id and show_in_myhome;
  end if;
  return null;
end;
$$;
revoke all on function public.request_removed_hides_condition() from public, anon, authenticated;
drop trigger if exists document_requests_removed_hides on public.document_requests;
create trigger document_requests_removed_hides after delete on public.document_requests
  for each row execute function public.request_removed_hides_condition();

select
  'MPS HQ conditions in MyHome installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'loan_conditions' and column_name in ('show_in_myhome', 'borrower_label', 'contact_id')) as columns_added,
  (select count(*) from pg_trigger where tgname in ('loan_conditions_guard_myhome', 'loan_conditions_sync_item', 'loan_conditions_removed', 'document_requests_shows_condition', 'document_requests_removed_hides')) as triggers,
  (select count(*) from public.loan_conditions where show_in_myhome) as showing;
