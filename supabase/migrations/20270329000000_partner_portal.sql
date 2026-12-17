-- MPS HQ: Partner Center and the realtor portal (Connor, 2026-12-16: "Yes, as planned").
--
-- Safe to re-run. Paste the whole file into the Supabase SQL Editor and run it;
-- a full run ends with one confirmation row.
--
-- 1. partners: Partner Center realtors (program 'partner_center': invited by a
--    loan officer or signed up by texting PARTNER) are kept apart from deal
--    contacts (program 'contact': added from a contract or a file's team).
--    A deal contact is never enrolled unless a loan officer invites them.
--    Also: headshot, brokerage logo and the co-branded link's name (slug).
-- 2. partner-brand: a public Storage bucket for headshots and logos (the
--    co-branded page is public). Only the partner-portal function writes it.
-- 3. partner_logins / partner_sessions / partner_events: a realtor's own
--    login, copied from MyHome v2: an 8-character temporary passcode (7 days,
--    only a bcrypt hash kept), their own passcode at the first sign-in, 5 wrong
--    tries lock it for 15 minutes, and only sessions the function made count.
--    RLS on with no policy: logins see only partner_login_status().
-- 4. loan_team_members.partner_can_view: "Share progress with agent", per file.
--    Off unless the buyer came through that agent's own link, and off again
--    when someone else takes the role. An agent sees stage and dates only.
-- 5. partner_requests: "Add property / request pre-approval" from the portal:
--    a starred task due today and a notification for the loan officer, with
--    the status (Pending LO review, Issued, Declined) the agent sees.
-- 6. Notification kinds partner_request and partner_lead.
-- 7. The functions the partner-portal Edge Function calls (service role only),
--    and the ones a team member calls (enroll, turn off, status).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. partners
-- ---------------------------------------------------------------------------

alter table public.partners add column if not exists program text not null default 'contact';
alter table public.partners add column if not exists headshot_path text;
alter table public.partners add column if not exists logo_path text;
alter table public.partners add column if not exists slug text;
alter table public.partners add column if not exists enrolled_at timestamptz;
alter table public.partners add column if not exists enrolled_by uuid;

do $$ begin
  alter table public.partners add constraint partners_program_check check (program in ('contact', 'partner_center'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.partners add constraint partners_slug_shape check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$');
exception when duplicate_object then null; end $$;
-- Images live under <company>/<partner>/ in partner-brand.
do $$ begin
  alter table public.partners add constraint partners_images_in_own_folder check (
    (headshot_path is null or headshot_path like organization_id::text || '/' || id::text || '/%')
    and (logo_path is null or logo_path like organization_id::text || '/' || id::text || '/%'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.partners add constraint partners_enrolled_by_fkey foreign key (enrolled_by) references public.profiles (id) on delete set null;
exception when duplicate_object then null; end $$;
-- One address per link, across every company (/prequal/<slug> names no company).
create unique index if not exists partners_slug_key on public.partners (slug) where slug is not null;

-- A partner can now also come from a PARTNER text.
alter table public.partners drop constraint if exists partners_added_from_check;
alter table public.partners add constraint partners_added_from_check check (added_from in ('file_team', 'website', 'manual', 'sms'));

comment on column public.partners.program is
  'contact = a deal contact (from a contract or a file''s team); partner_center = enrolled in the Partner Center (invited by a loan officer or opted in by text). Only partner_center_enroll() and partner_sms_signup() set it.';

-- ---------------------------------------------------------------------------
-- 2. Storage: partner-brand (public: the co-branded page shows these)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('partner-brand', 'partner-brand', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 3. Logins
-- ---------------------------------------------------------------------------

create table if not exists public.partner_logins (
  partner_id            uuid primary key,
  organization_id       uuid not null,
  -- The Supabase login the function made (never staff, never MyHome's).
  user_id               uuid unique,
  status                text not null default 'invited' check (status in ('invited', 'active', 'off')),
  passcode_hash         text not null check (passcode_hash like '$2%'),
  must_change_passcode  boolean not null default true,
  temporary_expires_at  timestamptz,
  failed_tries          smallint not null default 0,
  locked_until          timestamptz,
  invited_at            timestamptz not null default now(),
  invited_by            uuid,
  activated_at          timestamptz,
  last_signed_in_at     timestamptz,
  turned_off_at         timestamptz,
  changed_at            timestamptz not null default now(),
  constraint partner_logins_partner_fkey foreign key (partner_id, organization_id) references public.partners (id, organization_id) on delete cascade,
  constraint partner_logins_user_fkey foreign key (user_id) references auth.users (id) on delete set null,
  constraint partner_logins_invited_by_fkey foreign key (invited_by) references public.profiles (id) on delete set null,
  constraint partner_logins_temporary_expires check (not must_change_passcode or temporary_expires_at is not null)
);

create table if not exists public.partner_sessions (
  session_id  uuid primary key,
  partner_id  uuid not null references public.partner_logins (partner_id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists partner_sessions_partner_idx on public.partner_sessions (partner_id);

create table if not exists public.partner_events (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null,
  partner_id       uuid not null,
  kind             text not null check (kind in ('enrolled', 'sms_signup', 'passcode_reset', 'passcode_set', 'passcode_wrong', 'passcode_locked',
                                                 'signed_in', 'signed_out', 'turned_off', 'profile_updated', 'image_updated', 'prequal_lead', 'request')),
  loan_id          uuid,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  constraint partner_events_partner_fkey foreign key (partner_id, organization_id) references public.partners (id, organization_id) on delete cascade,
  constraint partner_events_loan_fkey foreign key (loan_id) references public.loans (id) on delete set null,
  constraint partner_events_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null
);
create index if not exists partner_events_partner_idx on public.partner_events (partner_id, created_at desc);

alter table public.partner_logins enable row level security;
alter table public.partner_sessions enable row level security;
alter table public.partner_events enable row level security;
revoke all on public.partner_logins from anon, authenticated;
revoke all on public.partner_sessions from anon, authenticated;
revoke all on public.partner_events from anon, authenticated;
grant select on public.partner_events to authenticated;
drop policy if exists "members see partner events" on public.partner_events;
create policy "members see partner events" on public.partner_events
  for select to authenticated using (public.is_org_member(organization_id));

-- ---------------------------------------------------------------------------
-- 4. Share progress with agent
-- ---------------------------------------------------------------------------

alter table public.loan_team_members add column if not exists partner_can_view boolean not null default false;
comment on column public.loan_team_members.partner_can_view is
  'Share progress with agent: this team member''s Partner Center portal shows the file''s stage and key dates (never documents, figures or notes). Turned off when someone else takes the role.';

create or replace function public.partner_view_follows_person()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.partner_id is distinct from old.partner_id and new.partner_can_view = old.partner_can_view then
    new.partner_can_view := false;
  end if;
  return new;
end;
$$;

drop trigger if exists loan_team_members_partner_view on public.loan_team_members;
create trigger loan_team_members_partner_view
  before update on public.loan_team_members
  for each row execute function public.partner_view_follows_person();

-- ---------------------------------------------------------------------------
-- 5. Requests from the portal
-- ---------------------------------------------------------------------------

create table if not exists public.partner_requests (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null,
  partner_id         uuid not null,
  loan_id            uuid not null,
  address            text not null check (length(trim(address)) between 3 and 200),
  city               text check (city is null or length(city) <= 100),
  state              text check (state is null or state ~ '^[A-Z]{2}$'),
  zip                text check (zip is null or zip ~ '^[0-9]{5}$'),
  purchase_price     numeric(12, 2) not null check (purchase_price between 1000 and 100000000),
  taxes_yearly       numeric(12, 2) check (taxes_yearly is null or taxes_yearly between 0 and 1000000),
  hoa_monthly        numeric(10, 2) check (hoa_monthly is null or hoa_monthly between 0 and 100000),
  target_closing_on  date,
  notes              text check (notes is null or length(notes) <= 1000),
  status             text not null default 'pending' check (status in ('pending', 'issued', 'declined')),
  task_id            uuid,
  decided_at         timestamptz,
  decided_by         uuid,
  created_at         timestamptz not null default now(),
  constraint partner_requests_partner_fkey foreign key (partner_id, organization_id) references public.partners (id, organization_id) on delete cascade,
  constraint partner_requests_loan_fkey foreign key (loan_id, organization_id) references public.loans (id, organization_id) on delete cascade,
  constraint partner_requests_task_fkey foreign key (task_id) references public.tasks (id) on delete set null,
  constraint partner_requests_decided_by_fkey foreign key (decided_by) references public.profiles (id) on delete set null
);
create index if not exists partner_requests_loan_idx on public.partner_requests (loan_id, created_at desc);
create index if not exists partner_requests_partner_idx on public.partner_requests (partner_id, created_at desc);

alter table public.partner_requests enable row level security;
revoke all on public.partner_requests from anon;
grant select on public.partner_requests to authenticated;
revoke insert, update, delete on public.partner_requests from authenticated;
drop policy if exists "members see partner requests" on public.partner_requests;
create policy "members see partner requests" on public.partner_requests
  for select to authenticated using (public.is_org_member(organization_id));

-- Issued or declined, by someone who can see the file (as themselves, so RLS on loans decides).
create or replace function public.decide_partner_request(p_request uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.partner_requests;
begin
  if p_status not in ('pending', 'issued', 'declined') then
    raise exception 'Unknown status.';
  end if;
  select * into r from public.partner_requests where id = p_request;
  if r.id is null
     or not public.has_org_role(r.organization_id, array['owner', 'admin', 'loan_officer', 'processor']::public.org_role[])
     or not exists (select 1 from public.loans l where l.id = r.loan_id and (public.has_org_role(l.organization_id, array['owner', 'admin']::public.org_role[]) or l.assigned_lo_id = auth.uid() or public.can_see_loan(l.id))) then
    raise exception 'That request isn''t on a file you can see.';
  end if;
  update public.partner_requests
  set status = p_status,
      decided_at = case when p_status = 'pending' then null else now() end,
      decided_by = case when p_status = 'pending' then null else auth.uid() end
  where id = r.id;
  -- Issued or declined finishes its task.
  if p_status <> 'pending' and r.task_id is not null then
    update public.tasks set completed_at = coalesce(completed_at, now()) where id = r.task_id;
  end if;
end;
$$;

revoke all on function public.decide_partner_request(uuid, text) from public, anon;
grant execute on function public.decide_partner_request(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Notification kinds
-- ---------------------------------------------------------------------------

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reply', 'needs_matching', 'send_failed', 'opted_out', 'scheduled_sent', 'scheduled_stopped', 'test', 'page_submission', 'estimate_picked', 'portal_request', 'portal_upload', 'application_submitted', 'nurture_reply', 'lead_added', 'stage_request', 'intake_submitted', 'intake_returned', 'myhome_request', 'partner_request', 'partner_lead'));

-- ---------------------------------------------------------------------------
-- 7. Functions
-- ---------------------------------------------------------------------------

-- A free link name from a person's name: "pat-lee", then "pat-lee-2" and so on.
create or replace function public.partner_make_slug(p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text := trim(both '-' from left(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), 40));
  v_try  text;
  n      integer := 1;
begin
  if length(v_base) < 3 then
    v_base := 'partner';
  end if;
  v_try := v_base;
  while exists (select 1 from public.partners where slug = v_try) loop
    n := n + 1;
    v_try := v_base || '-' || n;
  end loop;
  return v_try;
end;
$$;

-- A team member (owner, admin, loan officer) enrolls a partner in the Partner Center.
-- Needs an email (it's their login). Returns the partner, their email and link name.
create or replace function public.partner_center_enroll(p_partner uuid)
returns table (partner_id uuid, email text, slug text, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.partners;
begin
  select * into p from public.partners where id = p_partner;
  if p.id is null or not public.has_org_role(p.organization_id, array['owner', 'admin', 'loan_officer']::public.org_role[]) then
    raise exception 'That partner isn''t in your company.';
  end if;
  if p.kind <> 'realtor' then
    raise exception 'Only realtors can be in the Partner Center.';
  end if;
  if p.email_key is null then
    raise exception 'Add the partner''s email first: it''s how they sign in.';
  end if;
  if exists (select 1 from public.partners o join public.partner_logins l on l.partner_id = o.id
             where o.email_key = p.email_key and o.id <> p.id and l.status <> 'off') then
    raise exception 'Another Partner Center login already uses that email.';
  end if;
  update public.partners
  set program = 'partner_center',
      enrolled_at = coalesce(enrolled_at, now()),
      enrolled_by = coalesce(enrolled_by, auth.uid()),
      assigned_lo_id = coalesce(assigned_lo_id, auth.uid()),
      slug = coalesce(public.partners.slug, public.partner_make_slug(p.name))
  where id = p.id
  returning * into p;
  if not exists (select 1 from public.partner_events e where e.partner_id = p.id and e.kind = 'enrolled') then
    insert into public.partner_events (organization_id, partner_id, kind, created_by) values (p.organization_id, p.id, 'enrolled', auth.uid());
  end if;
  return query select p.id, p.email_key, p.slug, p.name;
end;
$$;

revoke all on function public.partner_center_enroll(uuid) from public, anon;
grant execute on function public.partner_center_enroll(uuid) to authenticated;

-- Can this team member change this partner (images, invite, turn off)?
create or replace function public.partner_center_can_edit(p_partner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.partners p where p.id = p_partner
                 and public.has_org_role(p.organization_id, array['owner', 'admin', 'loan_officer']::public.org_role[]));
$$;

revoke all on function public.partner_center_can_edit(uuid) from public, anon;
grant execute on function public.partner_center_can_edit(uuid) to authenticated;

-- Signs a partner out everywhere.
create or replace function public.partner_end_sessions(p_partner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.partner_sessions where partner_id = p_partner;
  delete from auth.sessions s using public.partner_logins l where l.partner_id = p_partner and s.user_id = l.user_id;
end;
$$;

-- A new temporary passcode (7 days): the old one and every session stop working.
create or replace function public.partner_set_temporary(p_partner uuid, p_passcode text, p_by uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.partners;
begin
  if p_passcode !~ '^[A-Z2-9]{8}$' then
    raise exception 'That temporary passcode isn''t valid.';
  end if;
  select * into p from public.partners where id = p_partner;
  if p.id is null or p.program <> 'partner_center' then
    raise exception 'That partner isn''t in the Partner Center.';
  end if;
  insert into public.partner_logins (partner_id, organization_id, status, passcode_hash, must_change_passcode, temporary_expires_at, invited_by)
  values (p.id, p.organization_id, 'invited', extensions.crypt(p_passcode, extensions.gen_salt('bf', 10)), true, now() + interval '7 days', p_by)
  on conflict (partner_id) do update
  set status = 'invited', passcode_hash = excluded.passcode_hash, must_change_passcode = true, temporary_expires_at = excluded.temporary_expires_at,
      failed_tries = 0, locked_until = null, invited_at = now(), invited_by = p_by, turned_off_at = null, changed_at = now();
  perform public.partner_end_sessions(p.id);
  insert into public.partner_events (organization_id, partner_id, kind, created_by) values (p.organization_id, p.id, 'passcode_reset', p_by);
end;
$$;

-- The partner whose login is this email (lowercased), or none.
create or replace function public.partner_login_for_email(p_email text)
returns table (partner_id uuid, organization_id uuid, user_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select l.partner_id, l.organization_id, l.user_id, l.status
  from public.partner_logins l
  join public.partners p on p.id = l.partner_id
  where p.email_key = lower(trim(p_email)) and p.program = 'partner_center'
  order by (l.status <> 'off') desc, l.invited_at desc
  limit 1;
$$;

-- Checks a typed passcode: ok, must_change, wrong, locked or expired (as MyHome).
create or replace function public.partner_check_passcode(p_partner uuid, p_passcode text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.partner_logins;
  v_typed text := left(coalesce(p_passcode, ''), 64);
begin
  select * into l from public.partner_logins where partner_id = p_partner for update;
  if l.partner_id is null or l.status = 'off' then
    perform extensions.crypt(v_typed, extensions.gen_salt('bf', 10));
    return 'wrong';
  end if;
  if l.locked_until > now() then
    return 'locked';
  end if;
  if l.must_change_passcode then
    v_typed := upper(regexp_replace(v_typed, '[\s-]', '', 'g'));
  end if;
  if extensions.crypt(v_typed, l.passcode_hash) <> l.passcode_hash then
    if l.failed_tries + 1 >= 5 then
      update public.partner_logins set failed_tries = 0, locked_until = now() + interval '15 minutes' where partner_id = l.partner_id;
      insert into public.partner_events (organization_id, partner_id, kind) values (l.organization_id, l.partner_id, 'passcode_locked');
      return 'locked';
    end if;
    update public.partner_logins set failed_tries = l.failed_tries + 1 where partner_id = l.partner_id;
    insert into public.partner_events (organization_id, partner_id, kind) values (l.organization_id, l.partner_id, 'passcode_wrong');
    return 'wrong';
  end if;
  if l.must_change_passcode and l.temporary_expires_at <= now() then
    return 'expired';
  end if;
  update public.partner_logins set failed_tries = 0, locked_until = null where partner_id = l.partner_id;
  return case when l.must_change_passcode then 'must_change' else 'ok' end;
end;
$$;

-- Their own passcode at the first sign-in: the temporary one stops working and other sessions end.
create or replace function public.partner_set_own(p_partner uuid, p_session uuid, p_passcode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.partner_logins;
begin
  select * into l from public.partner_logins where partner_id = p_partner for update;
  if l.partner_id is null or l.status = 'off' or not exists (select 1 from public.partner_sessions s where s.session_id = p_session and s.partner_id = p_partner) then
    raise exception 'Please sign in again.';
  end if;
  if not l.must_change_passcode then
    raise exception 'Your passcode is already set. Ask your loan officer to reset it.';
  end if;
  if l.temporary_expires_at <= now() then
    raise exception 'Your temporary passcode has expired. Ask your loan officer for a new one.';
  end if;
  if p_passcode is null or length(p_passcode) < 8 or length(p_passcode) > 64 then
    raise exception 'Use at least 8 characters.';
  end if;
  if extensions.crypt(upper(p_passcode), l.passcode_hash) = l.passcode_hash then
    raise exception 'Pick a password that is different from the temporary passcode.';
  end if;
  update public.partner_logins
  set passcode_hash = extensions.crypt(p_passcode, extensions.gen_salt('bf', 10)), must_change_passcode = false,
      temporary_expires_at = null, failed_tries = 0, locked_until = null, status = 'active',
      activated_at = coalesce(activated_at, now()), last_signed_in_at = now(), changed_at = now()
  where partner_id = p_partner;
  delete from public.partner_sessions where partner_id = p_partner and session_id <> p_session;
  delete from auth.sessions where user_id = l.user_id and id <> p_session;
  insert into public.partner_events (organization_id, partner_id, kind) values (l.organization_id, l.partner_id, 'passcode_set');
end;
$$;

-- Remembers a sign-in the function made (and forgets ones that are over).
create or replace function public.partner_add_session(p_partner uuid, p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.partner_sessions m where m.partner_id = p_partner and not exists (select 1 from auth.sessions s where s.id = m.session_id);
  insert into public.partner_sessions (session_id, partner_id) values (p_session, p_partner) on conflict (session_id) do nothing;
end;
$$;

-- Turn off a partner's portal login (a team member). Their link and records stay.
create or replace function public.partner_turn_off(p_partner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.partner_logins;
begin
  if not public.partner_center_can_edit(p_partner) then
    raise exception 'That partner isn''t in your company.';
  end if;
  update public.partner_logins set status = 'off', turned_off_at = now(), changed_at = now() where partner_id = p_partner returning * into l;
  if l.partner_id is null then
    raise exception 'That partner has no portal login.';
  end if;
  perform public.partner_end_sessions(p_partner);
  insert into public.partner_events (organization_id, partner_id, kind, created_by) values (l.organization_id, l.partner_id, 'turned_off', auth.uid());
end;
$$;

revoke all on function public.partner_turn_off(uuid) from public, anon;
grant execute on function public.partner_turn_off(uuid) to authenticated;

-- What the team sees about logins (never the passcode).
create or replace function public.partner_login_status()
returns table (partner_id uuid, status text, must_change_passcode boolean, temporary_expires_at timestamptz, invited_at timestamptz, activated_at timestamptz, last_signed_in_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select l.partner_id, l.status, l.must_change_passcode, l.temporary_expires_at, l.invited_at, l.activated_at, l.last_signed_in_at
  from public.partner_logins l
  where public.is_org_member(l.organization_id);
$$;

revoke all on function public.partner_login_status() from public, anon;
grant execute on function public.partner_login_status() to authenticated;

-- PARTNER by text (Zuop): find the realtor by phone, then email, in the loan officer's company, or add them;
-- enroll them (they asked) unless their login was turned off. The function then issues a temporary passcode
-- only when there's no login yet or it was never used.
create or replace function public.partner_sms_signup(p_signup jsonb)
returns table (partner_id uuid, organization_id uuid, slug text, email text, login_status text, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := nullif(lower(trim(coalesce(p_signup->>'email', ''))), '');
  v_phone text := nullif(right(regexp_replace(coalesce(p_signup->>'phone', ''), '\D', '', 'g'), 10), '');
  v_first text := left(trim(coalesce(p_signup->>'first_name', '')), 80);
  v_last  text := left(trim(coalesce(p_signup->>'last_name', '')), 80);
  v_org   uuid;
  v_lo    uuid;
  p       public.partners;
  v_new   boolean := false;
  v_login text;
begin
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'An email is required: it''s the partner''s login.';
  end if;
  if v_phone is not null and length(v_phone) < 10 then
    v_phone := null;
  end if;
  if length(trim(v_first || ' ' || v_last)) = 0 then
    raise exception 'A name is required.';
  end if;

  -- The named loan officer (assigned_lo is an email), otherwise the company owner.
  select m.user_id, m.organization_id into v_lo, v_org
  from public.organization_members m
  join public.profiles pr on pr.id = m.user_id
  where nullif(p_signup->>'assigned_lo', '') is not null and lower(pr.email) = lower(trim(p_signup->>'assigned_lo'))
  order by m.created_at
  limit 1;
  if v_org is null then
    select m.user_id, m.organization_id into v_lo, v_org
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.role = 'owner'
    order by o.created_at, m.created_at
    limit 1;
  end if;
  if v_org is null then
    raise exception 'No company is set up.';
  end if;

  select * into p from public.partners x where x.organization_id = v_org and v_phone is not null and x.phone_digits = v_phone order by x.created_at limit 1;
  if p.id is null then
    select * into p from public.partners x where x.organization_id = v_org and x.email_key = v_email limit 1;
  end if;
  if p.id is null then
    insert into public.partners (organization_id, kind, name, email, phone, added_from, assigned_lo_id, source, created_by)
    values (v_org, 'realtor', trim(v_first || ' ' || v_last), v_email, v_phone, 'sms', v_lo, 'PARTNER text', null)
    returning * into p;
    v_new := true;
  end if;
  if p.kind <> 'realtor' then
    raise exception 'That phone or email belongs to a % partner, not a realtor.', p.kind;
  end if;

  select l.status into v_login from public.partner_logins l where l.partner_id = p.id;
  if v_login = 'off' then
    return query select p.id, p.organization_id, p.slug, p.email_key, 'off'::text, v_new;
    return;
  end if;

  update public.partners x
  set program = 'partner_center',
      enrolled_at = coalesce(x.enrolled_at, now()),
      assigned_lo_id = coalesce(x.assigned_lo_id, v_lo),
      email = coalesce(x.email, v_email),
      phone = coalesce(x.phone, v_phone),
      slug = coalesce(x.slug, public.partner_make_slug(x.name))
  where x.id = p.id
  returning * into p;
  insert into public.partner_events (organization_id, partner_id, kind) values (p.organization_id, p.id, 'sms_signup');
  return query select p.id, p.organization_id, p.slug, p.email_key, coalesce(v_login, 'none'), v_new;
end;
$$;

-- The co-branded page: only public branding, for an enrolled realtor whose login isn't off.
create or replace function public.partner_prequal_page(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'partnerId', p.id,
    'partner', jsonb_build_object('name', p.name, 'licenseNumber', p.license_number, 'brokerage', p.company, 'phone', p.phone, 'email', p.email_key,
                                  'headshotPath', p.headshot_path, 'logoPath', p.logo_path),
    'lo', jsonb_build_object('name', coalesce(nullif(trim(lo.display_name), ''), lo.full_name), 'nmls', lo.nmls, 'phone', lo.phone, 'email', lo.email),
    'company', jsonb_build_object('name', o.name, 'nmls', o.nmls, 'phone', o.phone))
  from public.partners p
  join public.organizations o on o.id = p.organization_id
  left join public.profiles lo on lo.id = p.assigned_lo_id
  left join public.partner_logins l on l.partner_id = p.id
  where p.slug = lower(trim(p_slug)) and p.program = 'partner_center' and p.kind = 'realtor' and coalesce(l.status, 'invited') <> 'off'
  limit 1;
$$;

-- After intake_web_lead() made or found the file: the realtor goes on it as buyer's agent with progress shared,
-- unless someone else already has that role (then a note says so). The loan officer is told.
create or replace function public.partner_prequal_link(p_partner uuid, p_loan uuid, p_outcome text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.partners;
  l public.loans;
  t public.loan_team_members;
  v_result text;
  v_name text;
  v_contact uuid;
begin
  select * into p from public.partners where id = p_partner;
  select * into l from public.loans where id = p_loan and organization_id = p.organization_id;
  if p.id is null or l.id is null then
    raise exception 'Partner or file not found.';
  end if;
  select c.id, trim(concat_ws(' ', c.first_name, c.last_name)) into v_contact, v_name
  from public.loan_borrowers lb join public.contacts c on c.id = lb.contact_id
  where lb.loan_id = l.id and lb.role = 'primary' limit 1;
  select * into t from public.loan_team_members where loan_id = l.id and role = 'buyer_agent';
  if t.id is null then
    insert into public.loan_team_members (organization_id, loan_id, role, partner_id, name, partner_can_view)
    values (l.organization_id, l.id, 'buyer_agent', p.id, p.name, true);
    v_result := 'linked';
  elsif t.partner_id = p.id then
    update public.loan_team_members set partner_can_view = true where id = t.id;
    v_result := 'already';
  else
    insert into public.notes (organization_id, contact_id, loan_id, kind, body)
    select l.organization_id, v_contact, l.id, 'note', format('%s sent this borrower through their Partner Center link, but %s is already the buyer''s agent on this file, so nothing changed and %s can''t see it.', p.name, coalesce(nullif(trim(t.name), ''), 'someone else'), p.name)
    where v_contact is not null;
    v_result := 'other_agent';
  end if;
  insert into public.partner_events (organization_id, partner_id, kind, loan_id) values (p.organization_id, p.id, 'prequal_lead', l.id);
  perform public.notify_user(l.organization_id, l.assigned_lo_id, 'partner_lead',
    format('%s sent you %s', p.name, coalesce(nullif(v_name, ''), 'a new lead')),
    case p_outcome when 'new_lead' then 'New lead from their prequal link.' when 'existing_open_loan' then 'From their prequal link; this borrower already has an open file.' else 'From their prequal link.' end,
    '/loans/' || l.id::text, l.id);
  return v_result;
end;
$$;

-- What the signed-in realtor sees: their profile, their loan officer, and only files where they're the
-- buyer's or listing agent with progress shared, still open or closed in the last 60 days.
-- Stage and dates only: no figures, documents, conditions or notes.
create or replace function public.partner_portal_view(p_partner uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'partner', jsonb_build_object('id', p.id, 'name', p.name, 'licenseNumber', p.license_number, 'brokerage', p.company, 'phone', p.phone,
                                  'email', p.email_key, 'headshotPath', p.headshot_path, 'logoPath', p.logo_path, 'slug', p.slug),
    'lo', jsonb_build_object('name', coalesce(nullif(trim(lo.display_name), ''), lo.full_name), 'nmls', lo.nmls, 'phone', lo.phone, 'email', lo.email),
    'company', jsonb_build_object('name', o.name, 'nmls', o.nmls),
    'clients', coalesce((
      select jsonb_agg(c order by c->>'sortKey' desc)
      from (
        select jsonb_build_object(
          'loanId', l.id,
          'borrower', (select trim(concat_ws(' ', ct.first_name, ct.last_name)) from public.loan_borrowers lb join public.contacts ct on ct.id = lb.contact_id where lb.loan_id = l.id and lb.role = 'primary' limit 1),
          'role', t.role::text,
          'purpose', l.purpose::text,
          'stage', l.stage::text,
          'sortKey', coalesce(l.updated_at, l.created_at)::text,
          'createdOn', l.created_at::date,
          'contractDate', l.contract_date,
          'closingDate', l.closing_date,
          'stageDates', coalesce((select jsonb_object_agg(h.to_stage::text, h.first_on) from (select to_stage, min(changed_at)::date as first_on from public.loan_stage_history where loan_id = l.id group by to_stage) h), '{}'::jsonb),
          'milestones', coalesce((select jsonb_object_agg(m.milestone::text, m.reached_on) from public.loan_milestones m where m.loan_id = l.id), '{}'::jsonb),
          'steps', coalesce((select jsonb_object_agg(s.step_key, s.done_on) from public.loan_steps s where s.loan_id = l.id and s.step_key in ('appraisal', 'appraisal_received') and s.status = 'done'), '{}'::jsonb),
          'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'address', r.address, 'city', r.city, 'state', r.state, 'zip', r.zip, 'purchasePrice', r.purchase_price,
                                                                  'status', r.status, 'createdAt', r.created_at, 'decidedAt', r.decided_at) order by r.created_at desc)
                                from public.partner_requests r where r.loan_id = l.id and r.partner_id = p.id), '[]'::jsonb)
        ) as c
        from public.loan_team_members t
        join public.loans l on l.id = t.loan_id
        where t.partner_id = p.id and t.partner_can_view and t.role in ('buyer_agent', 'listing_agent')
          and l.stage not in ('lost', 'nurture')
          and (l.stage <> 'closed' or coalesce(l.closing_date, l.updated_at::date) >= current_date - 60)
      ) x
    ), '[]'::jsonb))
  from public.partners p
  join public.organizations o on o.id = p.organization_id
  left join public.profiles lo on lo.id = p.assigned_lo_id
  where p.id = p_partner and p.program = 'partner_center';
$$;

-- Add property / request pre-approval: only on a shared file that's pre-qualified, pre-approved or home shopping.
-- A starred task due today for the file's loan officer, and a notification.
create or replace function public.partner_request_create(p_partner uuid, p_loan uuid, p_request jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.partners;
  l public.loans;
  v_id uuid;
  v_task uuid;
  v_addr text := left(trim(coalesce(p_request->>'address', '')), 200);
  v_price numeric := nullif(p_request->>'purchasePrice', '')::numeric;
  v_name text;
  v_contact uuid;
begin
  select * into p from public.partners where id = p_partner and program = 'partner_center';
  select l2.* into l from public.loans l2
  join public.loan_team_members t on t.loan_id = l2.id and t.partner_id = p_partner and t.partner_can_view and t.role in ('buyer_agent', 'listing_agent')
  where l2.id = p_loan;
  if p.id is null or l.id is null then
    raise exception 'That client isn''t shared with you.';
  end if;
  if l.stage not in ('pre_qualified', 'pre_approved', 'home_search') then
    raise exception 'Pre-approval requests are for clients who are pre-qualified or pre-approved.';
  end if;
  if (select count(*) from public.partner_requests r where r.partner_id = p.id and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'That''s a lot of requests today. Please call your loan officer.';
  end if;
  if v_addr = '' or v_price is null then
    raise exception 'Give the property address and the purchase price.';
  end if;
  select c.id, trim(concat_ws(' ', c.first_name, c.last_name)) into v_contact, v_name
  from public.loan_borrowers lb join public.contacts c on c.id = lb.contact_id where lb.loan_id = l.id and lb.role = 'primary' limit 1;

  insert into public.tasks (organization_id, loan_id, title, due_on, assigned_to, created_by, action, starred)
  values (l.organization_id, l.id, left(format('Pre-approval letter for %s: %s, %s (asked by %s)', coalesce(nullif(v_name, ''), 'borrower'), v_addr, to_char(v_price, 'FM$999,999,999'), p.name), 300),
          current_date, l.assigned_lo_id, null, 'other', true)
  returning id into v_task;

  insert into public.partner_requests (organization_id, partner_id, loan_id, address, city, state, zip, purchase_price, taxes_yearly, hoa_monthly, target_closing_on, notes, task_id)
  values (l.organization_id, p.id, l.id, v_addr,
          nullif(left(trim(coalesce(p_request->>'city', '')), 100), ''),
          nullif(upper(trim(coalesce(p_request->>'state', ''))), ''),
          nullif(trim(coalesce(p_request->>'zip', '')), ''),
          v_price,
          nullif(p_request->>'taxesYearly', '')::numeric,
          nullif(p_request->>'hoaMonthly', '')::numeric,
          nullif(p_request->>'targetClosingOn', '')::date,
          nullif(left(trim(coalesce(p_request->>'notes', '')), 1000), ''),
          v_task)
  returning id into v_id;

  insert into public.notes (organization_id, contact_id, loan_id, kind, body)
  select l.organization_id, v_contact, l.id, 'note', left(format('%s asked for a pre-approval letter from the Partner Center: %s%s, price %s%s%s%s%s.',
    p.name, v_addr,
    coalesce(', ' || nullif(concat_ws(' ', nullif(p_request->>'city', ''), nullif(upper(p_request->>'state'), ''), nullif(p_request->>'zip', '')), ''), ''),
    to_char(v_price, 'FM$999,999,999'),
    coalesce(', taxes ' || to_char(nullif(p_request->>'taxesYearly', '')::numeric, 'FM$999,999,999') || '/yr', ''),
    coalesce(', HOA ' || to_char(nullif(p_request->>'hoaMonthly', '')::numeric, 'FM$999,999') || '/mo', ''),
    coalesce(', target closing ' || nullif(p_request->>'targetClosingOn', ''), ''),
    coalesce('. Note: ' || nullif(trim(p_request->>'notes'), ''), '')), 2000)
  where v_contact is not null;

  insert into public.partner_events (organization_id, partner_id, kind, loan_id) values (p.organization_id, p.id, 'request', l.id);
  perform public.notify_user(l.organization_id, l.assigned_lo_id, 'partner_request',
    format('%s asks for a pre-approval letter', p.name),
    left(format('%s: %s, %s', coalesce(nullif(v_name, ''), 'Borrower'), v_addr, to_char(v_price, 'FM$999,999,999')), 500),
    '/loans/' || l.id::text, v_id);
  return v_id;
end;
$$;

-- The realtor's own profile (not their email: it's their login, so the loan officer changes it).
create or replace function public.partner_profile_save(p_partner uuid, p_fields jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.partners;
begin
  select * into p from public.partners where id = p_partner and program = 'partner_center';
  if p.id is null then
    raise exception 'Partner not found.';
  end if;
  update public.partners
  set name = coalesce(nullif(left(trim(p_fields->>'name'), 120), ''), name),
      phone = case when p_fields ? 'phone' then nullif(left(trim(p_fields->>'phone'), 40), '') else phone end,
      license_number = case when p_fields ? 'licenseNumber' then nullif(left(trim(p_fields->>'licenseNumber'), 40), '') else license_number end,
      company = case when p_fields ? 'brokerage' then nullif(left(trim(p_fields->>'brokerage'), 120), '') else company end,
      updated_at = now()
  where id = p.id;
  insert into public.partner_events (organization_id, partner_id, kind) values (p.organization_id, p.id, 'profile_updated');
end;
$$;

-- Only the partner-portal function (service role) calls these.
revoke all on function public.partner_make_slug(text) from public, anon, authenticated;
revoke all on function public.partner_end_sessions(uuid) from public, anon, authenticated;
revoke all on function public.partner_set_temporary(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.partner_login_for_email(text) from public, anon, authenticated;
revoke all on function public.partner_check_passcode(uuid, text) from public, anon, authenticated;
revoke all on function public.partner_set_own(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.partner_add_session(uuid, uuid) from public, anon, authenticated;
revoke all on function public.partner_sms_signup(jsonb) from public, anon, authenticated;
revoke all on function public.partner_prequal_page(text) from public, anon, authenticated;
revoke all on function public.partner_prequal_link(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.partner_portal_view(uuid) from public, anon, authenticated;
revoke all on function public.partner_request_create(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.partner_profile_save(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.partner_view_follows_person() from public, anon, authenticated;
grant execute on function public.partner_make_slug(text) to service_role;
grant execute on function public.partner_end_sessions(uuid) to service_role;
grant execute on function public.partner_set_temporary(uuid, text, uuid) to service_role;
grant execute on function public.partner_login_for_email(text) to service_role;
grant execute on function public.partner_check_passcode(uuid, text) to service_role;
grant execute on function public.partner_set_own(uuid, uuid, text) to service_role;
grant execute on function public.partner_add_session(uuid, uuid) to service_role;
grant execute on function public.partner_sms_signup(jsonb) to service_role;
grant execute on function public.partner_prequal_page(text) to service_role;
grant execute on function public.partner_prequal_link(uuid, uuid, text) to service_role;
grant execute on function public.partner_portal_view(uuid) to service_role;
grant execute on function public.partner_request_create(uuid, uuid, jsonb) to service_role;
grant execute on function public.partner_profile_save(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Confirmation: a full run ends by showing this row.
-- ---------------------------------------------------------------------------

select
  'MPS HQ Partner Center portal installed' as result,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'partners' and column_name in ('program', 'headshot_path', 'logo_path', 'slug', 'enrolled_at', 'enrolled_by')) as partner_columns_should_be_6,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('partner_logins', 'partner_sessions', 'partner_events', 'partner_requests')) as tables_should_be_4,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'loan_team_members' and column_name = 'partner_can_view') as share_column_should_be_1,
  (select count(*) from storage.buckets where id = 'partner-brand' and public) as bucket_should_be_1,
  (select count(*) from public.partners where program = 'partner_center') as enrolled_partners,
  has_table_privilege('authenticated', 'public.partner_logins', 'select') as logins_can_read_should_be_false;
