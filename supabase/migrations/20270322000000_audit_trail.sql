-- MPS HQ: the audit trail (Connor, 2026-12-14, file management step 5).
--
-- Stage history, issued letters and the change log were already kept. This adds
-- what wasn't:
--   loan_condition_events  one row each time a condition is added, changes
--                          status, is reworded or is removed, with who and when.
--                          Written only by the database; nobody can edit it.
--                          A removed condition's rows stay.
--   loan_change_log        also covers the loan's main facts (amount, rate,
--                          term, program, lender, loan numbers, purpose,
--                          occupancy, price), a corrected lost reason, and a
--                          pre-approval letter removed from a file.
--
-- Conditions already on files get the rows that are known: when each was added
-- and by whom, and its latest status with its date (who changed it wasn't kept).
-- Deleting a whole file still deletes its history with it.
-- Deletes nothing. Safe to run more than once. Ends with a confirmation row.

-- ---------------------------------------------------------------------------
-- Condition history
-- ---------------------------------------------------------------------------

create table if not exists public.loan_condition_events (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null,
  loan_id          uuid not null,
  -- Empty once the condition is removed; its words stay in body.
  condition_id     uuid,
  event            text not null check (event in ('added', 'status', 'reworded', 'removed')),
  body             text not null,
  old_status       text,
  new_status       text,
  note             text,
  changed_by       uuid,
  changed_at       timestamptz not null default now(),
  constraint loan_condition_events_loan_id_fkey
    foreign key (loan_id, organization_id) references public.loans (id, organization_id) on delete cascade,
  constraint loan_condition_events_condition_id_fkey
    foreign key (condition_id) references public.loan_conditions (id) on delete set null,
  constraint loan_condition_events_changed_by_fkey
    foreign key (changed_by) references public.profiles (id) on delete set null
);

create index if not exists loan_condition_events_loan_idx on public.loan_condition_events (loan_id, changed_at);
create index if not exists loan_condition_events_condition_idx on public.loan_condition_events (condition_id);

alter table public.loan_condition_events enable row level security;
drop policy if exists "members see condition history on permitted loans" on public.loan_condition_events;
create policy "members see condition history on permitted loans" on public.loan_condition_events
  for select to authenticated using (public.can_see_loan(loan_id));
-- No insert, update or delete policy: only the trigger writes.
revoke all on public.loan_condition_events from anon, authenticated;
grant select on public.loan_condition_events to authenticated;

create or replace function public.log_condition_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.loan_condition_events (organization_id, loan_id, condition_id, event, body, new_status, changed_by)
    values (new.organization_id, new.loan_id, new.id, 'added', new.body, new.status::text, coalesce(auth.uid(), new.created_by));
    return new;
  end if;
  if tg_op = 'DELETE' then
    -- Deleting the whole file takes its conditions with it: nothing to keep then.
    if exists (select 1 from public.loans l where l.id = old.loan_id) then
      insert into public.loan_condition_events (organization_id, loan_id, event, body, old_status, changed_by)
      values (old.organization_id, old.loan_id, 'removed', old.body, old.status::text, auth.uid());
    end if;
    return old;
  end if;
  if new.body is distinct from old.body then
    insert into public.loan_condition_events (organization_id, loan_id, condition_id, event, body, note, changed_by)
    values (new.organization_id, new.loan_id, new.id, 'reworded', new.body, 'Was: ' || old.body, auth.uid());
  end if;
  if new.status is distinct from old.status then
    insert into public.loan_condition_events (organization_id, loan_id, condition_id, event, body, old_status, new_status, changed_by)
    values (new.organization_id, new.loan_id, new.id, 'status', new.body, old.status::text, new.status::text, auth.uid());
  end if;
  return new;
end;
$$;

revoke all on function public.log_condition_event() from public, anon, authenticated;

-- What is known about the conditions already on files (first run only, per condition).
insert into public.loan_condition_events (organization_id, loan_id, condition_id, event, body, new_status, note, changed_by, changed_at)
select c.organization_id, c.loan_id, c.id, x.event, c.body, x.new_status, x.note, x.changed_by, x.changed_at
from public.loan_conditions c
cross join lateral (values
  ('added', null::text, null::text, c.created_by, c.created_at),
  ('status', c.status::text, 'Latest status when this history began; earlier changes and who made them weren''t kept', null::uuid, c.status_changed_at)
) as x(event, new_status, note, changed_by, changed_at)
where (x.event = 'added' or c.status::text <> 'outstanding')
  and not exists (select 1 from public.loan_condition_events e where e.condition_id = c.id)
order by x.changed_at;

drop trigger if exists loan_conditions_log_event on public.loan_conditions;
create trigger loan_conditions_log_event after insert or update or delete on public.loan_conditions
  for each row execute function public.log_condition_event();

-- ---------------------------------------------------------------------------
-- The change log also covers the loan's main facts and a corrected lost reason
-- ---------------------------------------------------------------------------

create or replace function public.log_loan_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(trim(current_setting('mps.change_reason', true)), '');
  v_by uuid := auth.uid();
begin
  insert into public.loan_change_log (organization_id, loan_id, field, old_value, new_value, changed_by, reason)
  select new.organization_id, new.id, f.field, f.old_value, f.new_value, v_by, v_reason
  from (values
    ('closing_date', old.closing_date::text, new.closing_date::text),
    ('funding_date', old.funding_date::text, new.funding_date::text),
    ('revenue_type', old.revenue_type::text, new.revenue_type::text),
    ('revenue_value', old.revenue_value::text, new.revenue_value::text),
    ('assigned_lo_id', old.assigned_lo_id::text, new.assigned_lo_id::text),
    ('comp_plan_id', old.comp_plan_id::text, new.comp_plan_id::text),
    ('lead_source_type', old.lead_source_type, new.lead_source_type),
    ('comp_base_mode', old.comp_base_mode, new.comp_base_mode),
    ('comp_base_bps', old.comp_base_bps::text, new.comp_base_bps::text),
    ('comp_split_pct', old.comp_split_pct::text, new.comp_split_pct::text),
    ('comp_member_type', old.comp_member_type, new.comp_member_type),
    ('comp_confirmed_at', old.comp_confirmed_at::text, new.comp_confirmed_at::text),
    ('comp_paid_on', old.comp_paid_on::text, new.comp_paid_on::text),
    ('review_status', old.review_status, new.review_status),
    ('review_received_on', old.review_received_on::text, new.review_received_on::text),
    ('review_skip', old.review_skip::text, new.review_skip::text),
    ('next_action', old.next_action, new.next_action),
    ('nurture_stage', old.nurture_stage, new.nurture_stage),
    ('nurture_obstacles', old.nurture_obstacles::text, new.nurture_obstacles::text),
    ('nurture_next_follow_up', old.nurture_next_follow_up::text, new.nurture_next_follow_up::text),
    ('loan_amount', old.loan_amount::text, new.loan_amount::text),
    ('purchase_price', old.purchase_price::text, new.purchase_price::text),
    ('note_rate', old.note_rate::text, new.note_rate::text),
    ('term_months', old.term_months::text, new.term_months::text),
    ('mortgage_type', old.mortgage_type::text, new.mortgage_type::text),
    ('purpose', old.purpose::text, new.purpose::text),
    ('occupancy', old.occupancy::text, new.occupancy::text),
    ('program_name', old.program_name, new.program_name),
    ('lender_name', old.lender_name, new.lender_name),
    ('lender_loan_number', old.lender_loan_number, new.lender_loan_number),
    ('arive_loan_number', old.arive_loan_number, new.arive_loan_number),
    -- Marking a file Lost, or reopening it, is already in the stage history with its reason.
    ('lost_reason', case when old.stage = new.stage then old.lost_reason end, case when old.stage = new.stage then new.lost_reason end)
  ) as f(field, old_value, new_value)
  where f.old_value is distinct from f.new_value;
  return new;
end;
$$;

revoke all on function public.log_loan_changes() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- A removed pre-approval letter leaves its details in the change log
-- ---------------------------------------------------------------------------

create or replace function public.log_letter_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One whose PDF never got made is taken back right away: it was never issued.
  if (old.document_id is not null or old.created_at < now() - interval '10 minutes')
    and exists (select 1 from public.loans l where l.id = old.loan_id) then
    insert into public.loan_change_log (organization_id, loan_id, field, old_value, changed_by)
    values (old.organization_id, old.loan_id, 'letter_removed',
      old.reference_number || ' v' || old.version || ', issued ' || old.issued_on || ', price ' || old.purchase_price || ', loan ' || old.loan_amount
        || coalesce(', ' || old.property_address, ''),
      auth.uid());
  end if;
  return old;
end;
$$;

revoke all on function public.log_letter_removed() from public, anon, authenticated;

drop trigger if exists preapproval_letters_log_removed on public.preapproval_letters;
create trigger preapproval_letters_log_removed after delete on public.preapproval_letters
  for each row execute function public.log_letter_removed();

select
  'MPS HQ audit trail installed' as result,
  (select count(*) from public.loan_conditions) as conditions,
  (select count(*) from public.loan_condition_events) as condition_history_rows,
  (select count(*) from pg_trigger where tgname in ('loan_conditions_log_event', 'loans_log_changes', 'preapproval_letters_log_removed')) as triggers;
