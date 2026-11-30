-- MPS HQ estimate comp (Connor, 2026-11-30).
--
-- estimate_comp: the loan officer's comp on one estimate. Only the file's loan
--   officer and the Admin login can read or write it; processors, LO assistants
--   and borrowers never can. pricing_scenarios.points_pct stays the points the
--   borrower sees (cost for the rate + borrower-paid comp); the cost for the
--   rate is worked out from the two (src/lib/calc/estimateComp.ts), so nothing
--   else in the app reads this table.
-- loans.discount_points_amount: may now be negative. Negative points are the
--   cost of the rate, never turned into a lender credit.
--
-- Safe to re-run. Ends with a confirmation row.

create table if not exists public.estimate_comp (
  pricing_scenario_id uuid primary key,
  loan_id             uuid not null,
  organization_id     uuid not null,
  paid_by             text not null check (paid_by in ('borrower', 'lender')),
  comp_pct            numeric(6, 3) not null check (comp_pct between 0 and 10),
  updated_by          uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now(),
  constraint estimate_comp_scenario_fkey foreign key (pricing_scenario_id, loan_id) references public.pricing_scenarios (id, loan_id) on delete cascade,
  constraint estimate_comp_loan_fkey foreign key (loan_id, organization_id) references public.loans (id, organization_id) on delete cascade
);
create index if not exists estimate_comp_loan_id_idx on public.estimate_comp (loan_id);

create or replace trigger estimate_comp_set_updated_at
  before update on public.estimate_comp
  for each row execute function public.set_updated_at();

alter table public.estimate_comp enable row level security;
revoke all on public.estimate_comp from anon;
grant select, insert, update, delete on public.estimate_comp to authenticated;

drop policy if exists "the file's lo and admin see comp" on public.estimate_comp;
create policy "the file's lo and admin see comp" on public.estimate_comp
  for select to authenticated using (public.file_role(loan_id) in ('lo', 'admin'));
drop policy if exists "the file's lo and admin add comp" on public.estimate_comp;
create policy "the file's lo and admin add comp" on public.estimate_comp
  for insert to authenticated with check (public.file_role(loan_id) in ('lo', 'admin'));
drop policy if exists "the file's lo and admin change comp" on public.estimate_comp;
create policy "the file's lo and admin change comp" on public.estimate_comp
  for update to authenticated using (public.file_role(loan_id) in ('lo', 'admin')) with check (public.file_role(loan_id) in ('lo', 'admin'));
drop policy if exists "the file's lo and admin remove comp" on public.estimate_comp;
create policy "the file's lo and admin remove comp" on public.estimate_comp
  for delete to authenticated using (public.file_role(loan_id) in ('lo', 'admin'));

alter table public.loans drop constraint if exists loans_discount_points_amount_check;

select
  'MPS HQ estimate comp installed' as result,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'estimate_comp') as policies,
  (select count(*) from pg_constraint where conrelid = 'public.loans'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%discount_points_amount%') as old_points_checks;
