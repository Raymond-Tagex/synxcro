-- SYNxCRO: sign in with the Tagex Identity & Access base, and Tagex-style Access Levels.
-- Run once in the SYNxCRO Supabase project, after 0001 and 0002.
-- SYNxCRO only READS the Tagex Airtable base. Nothing here writes to Airtable or changes a Tagex app.

-- Which login a company uses: SYNxCRO's own, or the Tagex Identity & Access base.
alter table public.companies add column if not exists identity_provider text not null default 'synxcro'
  check (identity_provider in ('synxcro', 'tagex_iam'));

-- Email domains that belong to a company (e.g. tagexenergy.co.za). Used to route sign-in.
create table if not exists public.company_domains (
  domain text primary key check (domain = lower(domain)),
  company_id uuid not null references public.companies (id) on delete cascade
);
alter table public.company_domains enable row level security;
drop policy if exists company_domains_read on public.company_domains;
create policy company_domains_read on public.company_domains for select using (public.is_member(company_id));

-- What each member may do. For Tagex staff this is copied from their Airtable Access Levels at sign-in.
alter table public.memberships add column if not exists source text not null default 'synxcro'
  check (source in ('synxcro', 'tagex_iam'));
alter table public.memberships add column if not exists role_label text;
alter table public.memberships add column if not exists permissions jsonb;
alter table public.memberships add column if not exists can_manage_users boolean not null default false;
alter table public.memberships add column if not exists flags jsonb not null default '{}'::jsonb;
alter table public.memberships add column if not exists iam_record_id text;
alter table public.memberships add column if not exists iam_synced_at timestamptz;

-- SYNxCRO's own sign-in lockout (it cannot write Tagex's lockout counter, which is in Airtable).
create table if not exists public.login_failures (
  email text primary key,
  attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.login_failures enable row level security; -- no policies: server only

-- Sign-in audit trail inside SYNxCRO.
create table if not exists public.auth_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  email text,
  company_id uuid references public.companies (id) on delete set null,
  action text not null,
  result text not null,
  reason text,
  ip text
);
alter table public.auth_events enable row level security;

-- Owners and people whose role can manage users count as managers.
create or replace function public.can_manage(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid()
      and (m.role in ('owner', 'office') or m.can_manage_users)
  );
$$;

drop policy if exists auth_events_read on public.auth_events;
create policy auth_events_read on public.auth_events for select using (company_id is not null and public.can_manage(company_id));

-- The permission check used by every table below.
-- With a permissions object (Tagex Access Levels): permissions -> module -> op must be true. Deny by default.
-- Without one (SYNxCRO's simple roles): owner/office do everything, field creates and edits, viewer only looks.
create or replace function public.can_do(cid uuid, module text, op text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when m.permissions is not null then coalesce((m.permissions -> module ->> op)::boolean, false)
      when op = 'view' then true
      when op in ('create', 'edit') then m.role in ('owner', 'office', 'field')
      else m.role in ('owner', 'office')
    end
    from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid()
  ), false);
$$;

-- Each SYNxCRO table is guarded by the Tagex module it corresponds to.
do $$
declare
  pair text[];
  t text;
  module text;
begin
  foreach pair slice 1 in array array[
    array['clients', 'clients'],
    array['sites', 'clients'],
    array['jobs', 'site_visits'],
    array['deliveries', 'delivery_notes'],
    array['delivery_items', 'delivery_lines'],
    array['signoffs', 'signatures']
  ] loop
    t := pair[1];
    module := pair[2];
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using (public.can_do(company_id, %2$L, ''view''))', t, module);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.can_do(company_id, %2$L, ''create''))', t, module);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('create policy %1$s_update on public.%1$s for update using (public.can_do(company_id, %2$L, ''edit'')) with check (public.can_do(company_id, %2$L, ''edit''))', t, module);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_delete on public.%1$s for delete using (public.can_do(company_id, %2$L, ''delete''))', t, module);
  end loop;
end $$;

-- Signing off a delivery also updates its status: allow that for anyone who may sign.
drop policy if exists deliveries_update on public.deliveries;
create policy deliveries_update on public.deliveries for update
  using (public.can_do(company_id, 'delivery_notes', 'edit') or public.can_do(company_id, 'signatures', 'create'))
  with check (public.can_do(company_id, 'delivery_notes', 'edit') or public.can_do(company_id, 'signatures', 'create'));
drop policy if exists delivery_items_update on public.delivery_items;
create policy delivery_items_update on public.delivery_items for update
  using (public.can_do(company_id, 'delivery_lines', 'edit') or public.can_do(company_id, 'signatures', 'create'))
  with check (public.can_do(company_id, 'delivery_lines', 'edit') or public.can_do(company_id, 'signatures', 'create'));

-- Connect a company to the Tagex Identity base. Run as: select public.connect_tagex_identity('Tagex Energy');
create or replace function public.connect_tagex_identity(p_company_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select id into cid from public.companies where name = p_company_name;
  if cid is null then raise exception 'No company called %', p_company_name; end if;
  update public.companies set identity_provider = 'tagex_iam' where id = cid;
  insert into public.company_domains (domain, company_id) values
    ('tagexenergy.co.za', cid), ('tagexenergy.local', cid)
  on conflict (domain) do update set company_id = excluded.company_id;
  return cid;
end;
$$;
revoke all on function public.connect_tagex_identity(text) from public, anon, authenticated;
