-- MPS HQ: new leads go to Zuop only by hand (Connor, 2026-12-11: "dont
-- automatically send new leads to the new crm, has to be manual").
-- Safe to run more than once. Ends with a confirmation row. Deletes no data.
--
-- Turns off the trigger 20270319000000_zuop_crm.sql added on loan_borrowers,
-- which asked the zuop function to add every new file's borrower to Zuop.
-- A lead now goes to Zuop only from the loan file's "…" menu → Send to Zuop CRM
-- (the zuop function, as the signed-in person). The function zuop_new_lead()
-- stays in place, unused, so turning it back on is one create trigger.
-- The Closed trigger (closed clients as past customers) is not changed here.

drop trigger if exists zuop_new_lead on public.loan_borrowers;

select
  'MPS HQ Zuop: new leads are manual only' as result,
  (select count(*) from pg_trigger where tgname = 'zuop_new_lead') as automatic_lead_trigger_left,
  (select count(*) from pg_trigger where tgname = 'zuop_closed') as closed_trigger;
