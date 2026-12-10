-- LOS cleanup (2026-12-10): pauses the scheduled jobs of the CRM parts that are
-- now switched off. DO NOT RUN until Connor says OK. Pausing only stops the
-- timer: no table, row or function is dropped or changed. Safe to re-run (a
-- job already paused is skipped). To turn one back on, re-run the script named
-- next to it in supabase/migrations.
-- Paste into Supabase → SQL Editor and press Run.

select cron.unschedule(jobname)
from cron.job
where jobname in (
  'mpshq-ghl-scheduled-send',  -- every minute: sends approved scheduled GHL messages (20261223000000_scheduled_sends.sql)
  'losuite-ghl-catch-up',      -- every 10 min: pulls missed GHL texts and emails (20261214000000_ghl_scheduler_opportunities.sql)
  'mpshq-lead-followups',      -- every 30 min: lead follow-up drafts + AI wording (20270204000000_lead_followup_wording.sql)
  'mpshq-nurture-drafts',      -- every 15 min: nurture check-in drafts + AI (20270207000000_nurture_followups.sql)
  'mpshq-review-requests',     -- daily: review request drafts (20270109000000_review_requests.sql)
  'mpshq-refi-benchmark-task'  -- Mon/Wed/Fri: "type benchmark rates" task (20261227000000_refi_watch_benchmarks.sql)
);
-- NOT paused on purpose: 'mpshq-hpi-refresh' (weekly). It also feeds MyHome's
-- home value, which stays. Pause it only if Connor decides MyHome can do without:
--   select cron.unschedule('mpshq-hpi-refresh');

-- Confirmation: what is still scheduled.
select jobname, schedule, active from cron.job order by jobname;
