-- SYNxCRO: team invites.
-- Run once in the SYNxCRO Supabase project (SQL Editor > New query > paste > Run), after 0001_init.sql.

-- Owners and office staff can invite people and manage invites.
create or replace function public.can_manage(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid() and m.role in ('owner', 'office')
  );
$$;

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null check (email = lower(email) and position('@' in email) > 1),
  role text not null default 'field' check (role in ('office', 'field', 'viewer')),
  full_name text,
  invited_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (company_id, email)
);

alter table public.invites enable row level security;

drop policy if exists invites_read on public.invites;
create policy invites_read on public.invites for select using (public.is_member(company_id));
drop policy if exists invites_insert on public.invites;
create policy invites_insert on public.invites for insert with check (public.can_manage(company_id));
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete using (public.can_manage(company_id) and accepted_at is null);

-- Owners can remove other members (never themselves).
drop policy if exists memberships_owner_delete on public.memberships;
create policy memberships_owner_delete on public.memberships for delete
  using (public.is_owner(company_id) and user_id <> auth.uid());

-- Called after sign-in: joins every company that invited this person's confirmed email address.
create or replace function public.accept_invites()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  n integer := 0;
  r record;
begin
  if auth.uid() is null then
    return 0;
  end if;
  select lower(u.email) into v_email
  from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then
    return 0;
  end if;
  for r in select * from public.invites i where i.email = v_email and i.accepted_at is null loop
    insert into public.memberships (company_id, user_id, role, full_name)
    values (r.company_id, auth.uid(), r.role, r.full_name)
    on conflict (company_id, user_id) do nothing;
    update public.invites set accepted_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.accept_invites() from public;
grant execute on function public.accept_invites() to authenticated;
