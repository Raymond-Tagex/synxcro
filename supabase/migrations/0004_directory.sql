-- SYNxCRO: its own user directory and Access Levels, managed by Admins inside SYNxCRO.
-- Run once in the SYNxCRO Supabase project, after 0001, 0002 and 0003.
-- Tagex users are COPIED in once from Airtable (read-only). After that SYNxCRO never reads or writes Airtable for them.

alter table public.companies drop constraint if exists companies_identity_provider_check;
alter table public.companies add constraint companies_identity_provider_check
  check (identity_provider in ('synxcro', 'tagex_iam', 'directory'));

alter table public.memberships drop constraint if exists memberships_source_check;
alter table public.memberships add constraint memberships_source_check
  check (source in ('synxcro', 'tagex_iam', 'directory'));

-- Only Admins (a role that can manage users) count as managers once a member has Access Levels.
create or replace function public.can_manage(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid()
      and (m.can_manage_users or (m.permissions is null and m.role in ('owner', 'office')))
  );
$$;

create table if not exists public.access_levels (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null,
  description text,
  permissions jsonb not null default '{}'::jsonb,
  can_manage_users boolean not null default false,
  can_edit_permissions boolean not null default false,
  can_delete_records boolean not null default false,
  can_export_data boolean not null default false,
  can_view_restricted boolean not null default false,
  approval_limit numeric not null default 0,
  default_scope text,
  active boolean not null default true,
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null check (email = lower(email)),
  full_name text,
  job_title text,
  status text not null default 'Active' check (status in ('Active', 'Disabled', 'Invited')),
  must_change_password boolean not null default false,
  mfa_enabled boolean not null default false,
  can_view_restricted boolean not null default false,
  permission_overrides jsonb,
  auth_user_id uuid references auth.users (id) on delete set null,
  source_id text,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, email)
);

create table if not exists public.person_levels (
  person_id uuid not null references public.people (id) on delete cascade,
  level_id uuid not null references public.access_levels (id) on delete cascade,
  primary key (person_id, level_id)
);

-- Password hashes and authenticator secrets: never readable from the browser, server only.
create table if not exists public.credentials (
  person_id uuid primary key references public.people (id) on delete cascade,
  password_hash text,
  mfa_secret text,
  updated_at timestamptz not null default now()
);

alter table public.access_levels enable row level security;
alter table public.people enable row level security;
alter table public.person_levels enable row level security;
alter table public.credentials enable row level security; -- no policies on purpose

-- Admins can look; every change goes through SYNxCRO's server after an Admin check.
drop policy if exists access_levels_read on public.access_levels;
create policy access_levels_read on public.access_levels for select using (public.can_manage(company_id));
drop policy if exists people_read on public.people;
create policy people_read on public.people for select using (public.can_manage(company_id));
drop policy if exists person_levels_read on public.person_levels;
create policy person_levels_read on public.person_levels for select
  using (exists (select 1 from public.people p where p.id = person_id and public.can_manage(p.company_id)));
