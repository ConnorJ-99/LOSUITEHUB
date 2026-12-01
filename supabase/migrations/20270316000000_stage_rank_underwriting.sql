-- MPS HQ: recording a milestone never moves a file backward (Connor, 2026-12-01).
--
-- stage_rank() was never told about the Underwriting stage (20270124), so a
-- milestone recorded on an Underwriting file moved it back to Processing.
-- No file is moved by this script. Safe to re-run. Ends with a confirmation row.

create or replace function public.stage_rank(s public.pipeline_stage)
returns integer
language sql immutable
as $$
  select case s::text
    when 'lead' then 1 when 'contacted' then 2 when 'pre_qualified' then 3 when 'pre_approved' then 4
    when 'home_search' then 5 when 'under_contract' then 6 when 'processing' then 7 when 'underwriting' then 8
    when 'clear_to_close' then 9 when 'closed' then 10
    else 0
  end
$$;

select
  'MPS HQ stage order installed' as result,
  public.stage_rank('processing') < public.stage_rank('underwriting') and public.stage_rank('underwriting') < public.stage_rank('clear_to_close') as underwriting_in_order,
  public.stage_rank('clear_to_close') < public.stage_rank('closed') as closed_is_last;
