-- LOS cleanup (2026-12-10): READ ONLY. Lists the Pages links that stop working
-- now that Pages is switched off (FEATURES.pages = false). Changes nothing.
-- Paste into Supabase → SQL Editor and press Run. Safe to run any time.

-- 1. Every published page (its public address is https://app.mps.mortgage/p/<slug>),
--    with when it was published, how many people filled it out, and the last one.
select
  p.title,
  '/p/' || p.slug as address,
  p.published_at::date as published_on,
  count(s.id) as submissions,
  max(s.created_at)::date as last_submission
from public.pages p
left join public.page_submissions s on s.page_id = p.id
where p.status = 'published'
group by p.id, p.title, p.slug, p.published_at
order by max(s.created_at) desc nulls last, p.published_at desc;

-- 2. Personal form links still live (sent to a borrower, not expired).
select p.title, l.expires_at::date as expires_on, l.last_opened_at::date as last_opened
from public.page_links l
join public.pages p on p.id = l.page_id
where l.expires_at > now()
order by l.expires_at;
