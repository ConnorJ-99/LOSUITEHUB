-- MPS HQ: the qualifying interest rate on pre-approval letters (Connor, 2026-12-01).
--
--   preapproval_letters.qualifying_rate       the rate as issued (blank on letters issued before)
--   preapproval_letters.show_qualifying_rate  whether the letter shows it
-- Letters already issued don't change. Safe to re-run. Ends with a confirmation row.

alter table public.preapproval_letters add column if not exists qualifying_rate numeric(6, 3) check (qualifying_rate > 0 and qualifying_rate <= 30);
alter table public.preapproval_letters add column if not exists show_qualifying_rate boolean not null default true;

select
  'MPS HQ letter qualifying rate installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'preapproval_letters' and column_name in ('qualifying_rate', 'show_qualifying_rate')) as columns,
  (select count(*) from public.preapproval_letters) as letters,
  (select count(*) from public.preapproval_letters where qualifying_rate is not null) as letters_with_rate;
