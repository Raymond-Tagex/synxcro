-- SYNxCRO: O&M phase 3. Site information, as in the Tagex O&M platform (mod-siteinfo.js, reference only).
--
--   The permanent profile of a site and its system: one site_profiles row per site (the system, contract, monitoring,
--   service dates, status, notes and the document checklist), and site_equipment rows (each with its own serial number
--   and warranty expiry). Operational and technical only: no FICA, banking or financial fields, by design.
--   Governed by the Tagex 'site_information' module. Equipment is retired with a status, never deleted.
--   Every change is written to site_events.

create table if not exists public.site_profiles (
  site_id uuid primary key references public.sites (id),
  company_id uuid not null references public.companies (id) on delete cascade,
  sub_sol_number text,                       -- SUB / SOL number
  installation_category text check (installation_category in ('Project - PPA', 'Project - Direct Purchase', 'Residential - SUBS',
    'Residential - Direct Purchase', 'Commercial', 'Other')),
  site_type text check (site_type in ('Residential', 'Commercial', 'Industrial', 'Agricultural', 'Other')),
  system_status text check (system_status in ('Operational', 'Operational - Monitoring Issue', 'Partially Operational', 'Offline',
    'Under Maintenance', 'Awaiting Parts', 'Awaiting Client', 'Awaiting Insurance', 'Decommissioned', 'Unknown')),
  -- People
  responsible_person text,
  project_manager text,
  operations_manager text,
  team_leader text,
  -- Site contact
  site_contact text,
  cell_number text,
  alternative_number text,
  email text,
  postal_address text,
  -- Dates
  installation_date date,
  om_start_date date,
  last_service_date date,
  next_service_date date,
  -- Contract (type and term only; no money)
  contract_type text check (contract_type in ('PPA', 'SUB', 'Direct Purchase', 'Rental', 'Other')),
  contract_signed_date date,
  contract_term text,
  buyout_info text,
  om_agreement text,
  om_contact text,
  -- System
  panel_make text, panel_model text, panel_qty integer check (panel_qty is null or panel_qty >= 0), panel_kwp numeric(10, 2),
  inverter_make text, inverter_model text, inverter_qty integer check (inverter_qty is null or inverter_qty >= 0), inverter_kw numeric(10, 2),
  battery_make text, battery_model text, battery_qty integer check (battery_qty is null or battery_qty >= 0), battery_kwh numeric(10, 2),
  monitoring_system text,
  monitoring_platform text,
  monitoring_reference text,
  -- Notes
  operational_requirements text,
  technical_notes text,
  om_notes text,
  -- Document checklist: { "Electrical CoC": "Complete", "SLD": "Missing", ... }
  documents jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.site_equipment (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  site_id uuid not null references public.sites (id),
  equipment_type text not null check (equipment_type in ('PV Module', 'Inverter', 'Battery', 'Monitoring', 'DB', 'Meter', 'Mounting', 'Cabling', 'Other')),
  manufacturer text,
  model text,
  serial_number text,
  quantity integer not null default 1 check (quantity > 0),
  installation_date date,
  warranty_expiry date,
  status text not null default 'Active' check (status in ('Active', 'Faulty', 'Removed', 'Replaced', 'RMA', 'Under Warranty Claim', 'Unknown')),
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists site_equipment_site on public.site_equipment (site_id);
create index if not exists site_equipment_serial on public.site_equipment (company_id, serial_number);

create table if not exists public.site_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  site_id uuid not null references public.sites (id),
  text text not null,
  by_name text,
  by_email text,
  created_at timestamptz not null default now()
);
create index if not exists site_events_site on public.site_events (site_id, created_at desc);

-- A ticket may name the equipment it is about.
alter table public.tickets add column if not exists equipment_id uuid references public.site_equipment (id);

do $$
declare t text;
begin
  foreach t in array array['site_profiles', 'site_equipment', 'site_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using (public.can_do(company_id, ''site_information'', ''view''))', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.can_do(company_id, ''site_information'', ''create'') or public.can_do(company_id, ''site_information'', ''edit''))', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_delete on public.%1$s for delete using (false)', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
  end loop;
end $$;
create policy site_profiles_update on public.site_profiles for update
  using (public.can_do(company_id, 'site_information', 'edit')) with check (public.can_do(company_id, 'site_information', 'edit'));
create policy site_equipment_update on public.site_equipment for update
  using (public.can_do(company_id, 'site_information', 'edit')) with check (public.can_do(company_id, 'site_information', 'edit'));
create policy site_events_update on public.site_events for update using (false);   -- history is never edited
