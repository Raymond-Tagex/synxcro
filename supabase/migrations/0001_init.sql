-- SYNxCRO: first database schema.
-- Run this once in the SYNxCRO Supabase project (SQL Editor > New query > paste > Run).
-- It only creates new tables in the new SYNxCRO database. It never touches Tagex's Airtable bases.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Companies and who belongs to them
-- ---------------------------------------------------------------------------
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  plan text not null default 'starter' check (plan in ('starter', 'pro', 'enterprise')),
  modules text[] not null default array['schedule', 'deliver'],
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'office' check (role in ('owner', 'office', 'field', 'viewer')),
  full_name text,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

-- Helpers used by every security rule below.
create or replace function public.is_member(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m where m.company_id = cid and m.user_id = auth.uid());
$$;

create or replace function public.can_edit(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid() and m.role in ('owner', 'office', 'field')
  );
$$;

create or replace function public.is_owner(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid() and m.role = 'owner'
  );
$$;

-- A signed-in person creates a company and becomes its owner.
create or replace function public.create_company(p_name text, p_full_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  insert into public.companies (name) values (trim(p_name)) returning id into new_id;
  insert into public.memberships (company_id, user_id, role, full_name)
  values (new_id, auth.uid(), 'owner', nullif(trim(coalesce(p_full_name, '')), ''));
  return new_id;
end;
$$;

revoke all on function public.create_company(text, text) from public;
grant execute on function public.create_company(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Shared core: clients and sites (used by every module)
-- ---------------------------------------------------------------------------
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null,
  contact_name text,
  phone text,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  name text not null,
  address text,
  notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Schedule module
-- ---------------------------------------------------------------------------
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  title text not null,
  job_type text not null default 'general' check (job_type in ('om', 'ci', 'residential', 'general')),
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'done', 'cancelled')),
  scheduled_date date,
  start_time time,
  crew text,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Deliver module
-- ---------------------------------------------------------------------------
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  job_id uuid references public.jobs (id) on delete set null,
  reference text,
  status text not null default 'pending' check (status in ('pending', 'dispatched', 'delivered', 'partial', 'failed')),
  planned_date date,
  driver text,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.delivery_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  delivery_id uuid not null references public.deliveries (id) on delete cascade,
  description text not null,
  quantity numeric not null default 1 check (quantity >= 0),
  delivered_quantity numeric check (delivered_quantity >= 0)
);

create table if not exists public.signoffs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  delivery_id uuid not null unique references public.deliveries (id) on delete cascade,
  received_by text not null,
  signature text,
  notes text,
  signed_by uuid default auth.uid(),
  signed_at timestamptz not null default now()
);

create index if not exists jobs_company_date on public.jobs (company_id, scheduled_date);
create index if not exists deliveries_company_date on public.deliveries (company_id, planned_date);
create index if not exists sites_company on public.sites (company_id);
create index if not exists clients_company on public.clients (company_id);
create index if not exists delivery_items_delivery on public.delivery_items (delivery_id);

-- ---------------------------------------------------------------------------
-- Row-level security: each company sees only its own rows
-- ---------------------------------------------------------------------------
alter table public.companies enable row level security;
alter table public.memberships enable row level security;
alter table public.clients enable row level security;
alter table public.sites enable row level security;
alter table public.jobs enable row level security;
alter table public.deliveries enable row level security;
alter table public.delivery_items enable row level security;
alter table public.signoffs enable row level security;

drop policy if exists companies_read on public.companies;
create policy companies_read on public.companies for select using (public.is_member(id));
drop policy if exists companies_owner_update on public.companies;
create policy companies_owner_update on public.companies for update using (public.is_owner(id)) with check (public.is_owner(id));

drop policy if exists memberships_read on public.memberships;
create policy memberships_read on public.memberships for select using (public.is_member(company_id));
drop policy if exists memberships_owner_update on public.memberships;
create policy memberships_owner_update on public.memberships for update using (public.is_owner(company_id)) with check (public.is_owner(company_id));

do $$
declare t text;
begin
  foreach t in array array['clients', 'sites', 'jobs', 'deliveries', 'delivery_items', 'signoffs'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using (public.is_member(company_id))', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.can_edit(company_id))', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('create policy %1$s_update on public.%1$s for update using (public.can_edit(company_id)) with check (public.can_edit(company_id))', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_delete on public.%1$s for delete using (public.can_edit(company_id))', t);
  end loop;
end $$;
