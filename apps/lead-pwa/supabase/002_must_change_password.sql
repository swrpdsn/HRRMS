-- Owner-set passwords are temporary: the person must choose their own before the app works.
alter table public.crm_members add column if not exists must_change boolean not null default false;

create or replace function public.crm_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crm_members m
                 where m.user_id = auth.uid() and m.active and m.role in ('owner','admin')
                   and (m.role = 'owner' or not m.must_change))
$$;

create or replace function public.crm_can_site(sid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.crm_is_admin() or exists (
    select 1 from public.crm_member_sites s join public.crm_members m on m.user_id = s.user_id
    where s.user_id = auth.uid() and m.active and not m.must_change and s.site_id = sid)
$$;

create or replace function public.crm_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.crm_is_owner() then raise exception 'Only the owner can reset passwords'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Password must be at least 8 characters'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = p_user;
  update public.crm_members set must_change = true where user_id = p_user and role <> 'owner';
end $$;

create or replace function public.crm_add_member(p_name text, p_phone text, p_password text, p_role text, p_sites text[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.crm_is_owner() then raise exception 'Only the owner can add people'; end if;
  if p_role not in ('admin','lead') then raise exception 'Role must be admin or lead'; end if;
  uid := public.crm_make_user(p_phone, p_password);
  insert into public.crm_members (user_id, name, phone, role, must_change)
    values (uid, p_name, right(regexp_replace(p_phone, '\D', '', 'g'), 10), p_role, true);
  insert into public.crm_member_sites (user_id, site_id) select uid, unnest(coalesce(p_sites, '{}'));
  return uid;
end $$;

-- The signed-in person changes their own password; this is the only way must_change clears.
create or replace function public.crm_change_my_password(p_new text) returns void
language plpgsql security definer set search_path = '' as $$
declare ph text; cur text;
begin
  select m.phone into ph from public.crm_members m where m.user_id = auth.uid() and m.active;
  if ph is null then raise exception 'This account is not active'; end if;
  if length(coalesce(p_new, '')) < 8 then raise exception 'Password must be at least 8 characters'; end if;
  if regexp_replace(p_new, '\D', '', 'g') = ph and p_new ~ '^[0-9 +-]+$' then raise exception 'Choose a password that is not your phone number'; end if;
  select encrypted_password into cur from auth.users where id = auth.uid();
  if cur = extensions.crypt(p_new, cur) then raise exception 'Choose a new password, not the one Swaruup gave you'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf')), updated_at = now() where id = auth.uid();
  update public.crm_members set must_change = false where user_id = auth.uid();
end $$;

revoke all on function public.crm_change_my_password(text) from public, anon;
grant execute on function public.crm_change_my_password(text) to authenticated;
revoke execute on function public.crm_can_site(text), public.crm_is_admin() from anon;
