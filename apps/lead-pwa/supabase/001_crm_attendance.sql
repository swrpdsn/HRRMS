-- Credence site-lead attendance (separate from the Prisma HRMS tables)
create table public.crm_sites (
  id text primary key,
  name text not null,
  city text,
  mall text,
  required int,
  note text,
  updated_at timestamptz not null default now()
);

create table public.crm_staff (
  id text primary key,
  code text,
  name text not null,
  site_id text references public.crm_sites(id) on update cascade on delete set null,
  status text not null default 'Active' check (status in ('Active','YTJ','Notice','Break','Left')),
  designation text,
  doj date,
  lwd date,
  phone text,
  updated_at timestamptz not null default now()
);
create index crm_staff_site_idx on public.crm_staff(site_id);

-- Admin-only details: never visible to site leads
create table public.crm_staff_private (
  staff_id text primary key references public.crm_staff(id) on delete cascade,
  ctc numeric,
  emergency text,
  email text,
  exit_reason text,
  absconded boolean default false,
  notes text,
  alt text
);

create table public.crm_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  phone text not null unique,
  role text not null check (role in ('owner','admin','lead')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.crm_member_sites (
  user_id uuid references public.crm_members(user_id) on delete cascade,
  site_id text references public.crm_sites(id) on update cascade on delete cascade,
  primary key (user_id, site_id)
);

create table public.crm_attendance (
  date date not null,
  staff_id text not null references public.crm_staff(id) on delete cascade,
  site_id text not null references public.crm_sites(id) on update cascade on delete cascade,
  mark text not null check (mark in ('P','HD','WO','L','A')),
  marked_by uuid references auth.users(id) on delete set null,
  marked_at timestamptz not null default now(),
  primary key (date, staff_id)
);
create index crm_att_site_date_idx on public.crm_attendance(site_id, date);

-- Helpers (security definer so policies don't recurse)
create or replace function public.crm_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function public.crm_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crm_members m
                 where m.user_id = auth.uid() and m.active and m.role in ('owner','admin'))
$$;

create or replace function public.crm_is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crm_members m
                 where m.user_id = auth.uid() and m.active and m.role = 'owner')
$$;

create or replace function public.crm_can_site(sid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.crm_is_admin() or exists (
    select 1 from public.crm_member_sites s join public.crm_members m on m.user_id = s.user_id
    where s.user_id = auth.uid() and m.active and s.site_id = sid)
$$;

alter table public.crm_sites enable row level security;
alter table public.crm_staff enable row level security;
alter table public.crm_staff_private enable row level security;
alter table public.crm_members enable row level security;
alter table public.crm_member_sites enable row level security;
alter table public.crm_attendance enable row level security;

create policy crm_sites_read on public.crm_sites for select to authenticated using (public.crm_can_site(id));
create policy crm_sites_admin on public.crm_sites for all to authenticated using (public.crm_is_admin()) with check (public.crm_is_admin());

create policy crm_staff_read on public.crm_staff for select to authenticated using (public.crm_can_site(site_id));
create policy crm_staff_admin on public.crm_staff for all to authenticated using (public.crm_is_admin()) with check (public.crm_is_admin());

create policy crm_staff_private_admin on public.crm_staff_private for all to authenticated using (public.crm_is_admin()) with check (public.crm_is_admin());

create policy crm_members_read on public.crm_members for select to authenticated using (user_id = auth.uid() or public.crm_is_admin());
create policy crm_members_owner on public.crm_members for all to authenticated using (public.crm_is_owner()) with check (public.crm_is_owner());

create policy crm_member_sites_read on public.crm_member_sites for select to authenticated using (user_id = auth.uid() or public.crm_is_admin());
create policy crm_member_sites_owner on public.crm_member_sites for all to authenticated using (public.crm_is_owner()) with check (public.crm_is_owner());

create policy crm_att_read on public.crm_attendance for select to authenticated using (public.crm_can_site(site_id));
create policy crm_att_admin on public.crm_attendance for all to authenticated using (public.crm_is_admin()) with check (public.crm_is_admin());
-- Leads: own sites, today and the two days before, staff must belong to that site
create policy crm_att_lead_ins on public.crm_attendance for insert to authenticated with check (
  public.crm_can_site(site_id) and marked_by = auth.uid()
  and date between public.crm_today() - 2 and public.crm_today()
  and exists (select 1 from public.crm_staff s where s.id = staff_id and s.site_id = crm_attendance.site_id));
create policy crm_att_lead_upd on public.crm_attendance for update to authenticated
  using (public.crm_can_site(site_id) and date between public.crm_today() - 2 and public.crm_today())
  with check (public.crm_can_site(site_id) and marked_by = auth.uid()
  and date between public.crm_today() - 2 and public.crm_today()
  and exists (select 1 from public.crm_staff s where s.id = staff_id and s.site_id = crm_attendance.site_id));
create policy crm_att_lead_del on public.crm_attendance for delete to authenticated
  using (public.crm_can_site(site_id) and date between public.crm_today() - 2 and public.crm_today());

grant select, insert, update, delete on public.crm_sites, public.crm_staff, public.crm_staff_private,
  public.crm_members, public.crm_member_sites, public.crm_attendance to authenticated;
revoke all on public.crm_sites, public.crm_staff, public.crm_staff_private,
  public.crm_members, public.crm_member_sites, public.crm_attendance from anon;

-- Accounts: leads sign in with phone number + password. No SMS or email is sent.
create or replace function public.crm_login_email(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select right(regexp_replace(p_phone, '\D', '', 'g'), 10) || '@leads.credenceone.in'
$$;

create or replace function public.crm_make_user(p_phone text, p_password text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := gen_random_uuid(); em text := public.crm_login_email(p_phone);
begin
  if length(regexp_replace(p_phone, '\D', '', 'g')) < 10 then raise exception 'Enter a 10-digit phone number'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Password must be at least 8 characters'; end if;
  if exists (select 1 from auth.users where email = em) then raise exception 'This phone number already has an account'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', em,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true),
    'email', now(), now(), now());
  return uid;
end $$;
revoke all on function public.crm_make_user(text, text) from public, anon, authenticated;

-- One-time: the first person to open the app sets up the owner account.
create or replace function public.crm_needs_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.crm_members where role = 'owner')
$$;

create or replace function public.crm_claim_owner(p_name text, p_phone text, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform pg_advisory_xact_lock(4242);
  if not public.crm_needs_owner() then raise exception 'The owner account is already set up'; end if;
  uid := public.crm_make_user(p_phone, p_password);
  insert into public.crm_members (user_id, name, phone, role) values (uid, p_name, right(regexp_replace(p_phone, '\D', '', 'g'), 10), 'owner');
end $$;

-- Owner adds a lead or admin
create or replace function public.crm_add_member(p_name text, p_phone text, p_password text, p_role text, p_sites text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.crm_is_owner() then raise exception 'Only the owner can add people'; end if;
  if p_role not in ('admin','lead') then raise exception 'Role must be admin or lead'; end if;
  uid := public.crm_make_user(p_phone, p_password);
  insert into public.crm_members (user_id, name, phone, role) values (uid, p_name, right(regexp_replace(p_phone, '\D', '', 'g'), 10), p_role);
  insert into public.crm_member_sites (user_id, site_id) select uid, unnest(coalesce(p_sites, '{}'));
  return uid;
end $$;

create or replace function public.crm_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.crm_is_owner() then raise exception 'Only the owner can reset passwords'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Password must be at least 8 characters'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = p_user;
end $$;

revoke all on function public.crm_claim_owner(text, text, text), public.crm_needs_owner(),
  public.crm_add_member(text, text, text, text, text[]), public.crm_set_password(uuid, text) from public;
grant execute on function public.crm_needs_owner(), public.crm_claim_owner(text, text, text) to anon, authenticated;
grant execute on function public.crm_add_member(text, text, text, text, text[]), public.crm_set_password(uuid, text) to authenticated;
grant execute on function public.crm_today(), public.crm_is_admin(), public.crm_is_owner(), public.crm_can_site(text), public.crm_login_email(text) to anon, authenticated;

-- Applied after: anon does not need the access helpers.
revoke execute on function public.crm_can_site(text), public.crm_is_admin(), public.crm_is_owner() from anon;
