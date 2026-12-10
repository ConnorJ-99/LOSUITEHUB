-- LOS cleanup (Connor, 2026-12-10): MPS-HQ sends no messages, so "Copy MyHome
-- code" shows the borrower's MyHome code and personal link for Connor to paste
-- into his CRM, instead of the ghl function putting them in GoHighLevel.
-- The code and link token stay unreadable by logins (column grants); this one
-- function hands them to someone who can see the person and is in their
-- company, makes sure there is a live account (invite_to_myhome's checks),
-- marks it given out (code_sent_at) and logs a code_sent event (via copy).
-- Safe to re-run. Nothing is dropped or deleted.

create or replace function public.myhome_code_for_copy(p_contact_id uuid)
returns table (code text, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account public.borrower_accounts;
begin
  -- Every check (can see the person, has an email, not a team login, no other person on that email) and the invite itself.
  perform public.invite_to_myhome(p_contact_id, false);
  select * into v_account from public.borrower_accounts where contact_id = p_contact_id;
  if v_account.id is null or not public.can_see_contact(p_contact_id) or not public.is_org_member(v_account.organization_id) then
    raise exception 'That person isn''t on a file you can see.';
  end if;
  update public.borrower_accounts set code_sent_at = now() where id = v_account.id;
  insert into public.myhome_events (organization_id, account_id, contact_id, kind, created_by, detail)
  values (v_account.organization_id, v_account.id, p_contact_id, 'code_sent', auth.uid(), jsonb_build_object('via', 'copy'));
  return query select v_account.invite_code, v_account.invite_token;
end;
$$;

revoke all on function public.myhome_code_for_copy(uuid) from public, anon;
grant execute on function public.myhome_code_for_copy(uuid) to authenticated;

select 'myhome_code_for_copy ready' as result;
