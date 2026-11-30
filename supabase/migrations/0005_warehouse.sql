-- SYNxCRO: the warehouse chain, matching the Tagex delivery app.
-- Stock request (SR) -> picking slip (PS) -> delivery note (DN), a stock list, and
-- automatic numbering for SR, PS, DN and job cards (JC). The stock list is generic: any company can
-- upload it, capture it by hand, or (Tagex) import it read-only from its Airtable stock base.
-- Run once in the SYNxCRO Supabase project, after 0001 to 0004.
--
-- Rules carried over from the Tagex apps:
--   * Nothing is ever deleted. A cancelled request, slip or note is a status. (No delete policies.)
--   * A number is issued once, by the database, and is never reused.
--   * Counts and picked quantities: 0 is an answer, blank means nobody looked.

-- ── Numbering ────────────────────────────────────────────────────────────────────
-- Formats (same shape as Tagex): SR-2026-50001, PS-2026-50001, JC-2026-50001, DN-20261130-501.
-- Each company starts each type at its own number so SYNxCRO paper never clashes with the Tagex apps.

create table if not exists public.doc_number_settings (
  company_id uuid not null references public.companies (id) on delete cascade,
  doc_type text not null check (doc_type in ('SR', 'PS', 'DN', 'JC')),
  start_at integer not null check (start_at >= 1),
  updated_at timestamptz not null default now(),
  primary key (company_id, doc_type)
);

create table if not exists public.doc_counters (
  company_id uuid not null references public.companies (id) on delete cascade,
  doc_type text not null check (doc_type in ('SR', 'PS', 'DN', 'JC')),
  period text not null,               -- the year (SR, PS, JC) or the day (DN)
  last_value integer not null,
  primary key (company_id, doc_type, period)
);

alter table public.doc_number_settings enable row level security;
alter table public.doc_counters enable row level security;
drop policy if exists doc_number_settings_read on public.doc_number_settings;
create policy doc_number_settings_read on public.doc_number_settings for select using (public.is_member(company_id));
-- Settings are changed by Admins through the server; counters only by next_doc_number().

-- The next number for a document. Atomic: two saves in the same instant get different numbers.
create or replace function public.next_doc_number(cid uuid, p_type text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  per text;
  start_n integer;
  n integer;
begin
  if p_type not in ('SR', 'PS', 'DN', 'JC') then raise exception 'Unknown document type %', p_type; end if;
  if auth.uid() is not null and not public.is_member(cid) then raise exception 'Not allowed'; end if;
  per := case when p_type = 'DN' then to_char(today, 'YYYYMMDD') else to_char(today, 'YYYY') end;
  select s.start_at into start_n from public.doc_number_settings s where s.company_id = cid and s.doc_type = p_type;
  start_n := coalesce(start_n, case when p_type = 'DN' then 501 else 50001 end);

  insert into public.doc_counters as c (company_id, doc_type, period, last_value)
  values (cid, p_type, per, start_n)
  on conflict (company_id, doc_type, period)
  do update set last_value = greatest(c.last_value + 1, start_n)
  returning c.last_value into n;

  return case
    when p_type = 'DN' then 'DN-' || per || '-' || lpad(n::text, 3, '0')
    else p_type || '-' || per || '-' || lpad(n::text, 5, '0')
  end;
end $$;
revoke all on function public.next_doc_number(uuid, text) from public;
grant execute on function public.next_doc_number(uuid, text) to authenticated, service_role;

-- ── Job card numbers ────────────────────────────────────────────────────────────
alter table public.jobs add column if not exists jc_number text;
create unique index if not exists jobs_jc_number_unique on public.jobs (company_id, jc_number) where jc_number is not null;

-- ── Stock list (each company's own: uploaded, captured by hand, or imported) ─────────
create table if not exists public.stock_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  code text not null,                         -- the company's stock code
  name text not null,
  description text,
  unit text,
  category text,
  sub_category text,
  department text,
  stock_type text,
  status text not null default 'Active',      -- Active / Obsolete / Discontinued / Under Review / Not in source list
  current_stock numeric,
  warehouse text,
  storage_location text,
  bin_number text,
  manufacturer text,
  manufacturer_part text,
  unit_cost numeric,
  last_purchase_price numeric,
  selling_price numeric,
  source text not null default 'manual' check (source in ('manual', 'upload', 'airtable')),
  source_id text,                             -- record id in the source system, when imported
  synced_at timestamptz,
  updated_at timestamptz not null default now(),
  search text generated always as (lower(code || ' ' || name || ' ' || coalesce(description, '') || ' ' || coalesce(manufacturer_part, ''))) stored,
  unique (company_id, code)
);

-- ── Stock requests (Tagex: BOM Sheets / BOM Items) ───────────────────────────────
create table if not exists public.stock_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  number text not null,
  status text not null default 'Requested'
    check (status in ('Requested', 'Part Picked', 'Checked', 'Stock Check Only', 'Converted To Picking Slip', 'Cancelled')),
  job_id uuid references public.jobs (id) on delete set null,
  site_id uuid references public.sites (id) on delete set null,
  client_id uuid references public.clients (id) on delete set null,
  request_site text,
  requested_by text,
  required_by date,
  priority text not null default 'Normal' check (priority in ('Normal', 'Urgent')),
  notes text,
  entered_by uuid default auth.uid(),
  entered_by_email text,
  requested_at timestamptz not null default now(),
  checked_by text,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, number)
);

create table if not exists public.stock_request_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  request_id uuid not null references public.stock_requests (id) on delete cascade,
  line_no integer not null,
  stock_item_id uuid references public.stock_items (id) on delete set null,
  code text,                                  -- as typed or imported, kept even when unmatched
  description text not null,
  unit text,
  qty_required numeric not null check (qty_required >= 0),
  qty_found numeric check (qty_found >= 0),   -- the JHB count; 0 allowed, null = not counted
  not_required boolean not null default false,
  picking_slip_id uuid,                       -- the slip that took this line (set by the server, once)
  removed boolean not null default false,     -- taken off by an Admin's Edit lines: never deleted
  note text,
  unique (request_id, line_no)
);

-- ── Picking slips ───────────────────────────────────────────────────────────────
create table if not exists public.picking_slips (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  number text not null,
  status text not null default 'Draft'
    check (status in ('Draft', 'Submitted', 'Partially Picked', 'Picked', 'Short', 'Converted To Delivery Note', 'Cancelled')),
  request_id uuid references public.stock_requests (id) on delete set null,
  job_id uuid references public.jobs (id) on delete set null,
  site_id uuid references public.sites (id) on delete set null,
  client_id uuid references public.clients (id) on delete set null,
  site_name text,
  client_name text,
  priority text not null default 'Normal' check (priority in ('Normal', 'Urgent')),
  required_by date,
  special_instructions text,
  warehouse_notes text,
  locked boolean not null default false,      -- signed by the warehouse: picked quantities are evidence
  picked_by text,
  picked_at timestamptz,
  signature text,
  delivery_id uuid references public.deliveries (id) on delete set null,
  created_by uuid default auth.uid(),
  created_by_email text,
  created_at timestamptz not null default now(),
  unique (company_id, number)
);

create table if not exists public.picking_slip_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  slip_id uuid not null references public.picking_slips (id) on delete cascade,
  line_no integer not null,
  request_line_id uuid references public.stock_request_lines (id) on delete set null,
  stock_item_id uuid references public.stock_items (id) on delete set null,
  code text,
  description text not null,
  unit text,
  warehouse_location text,
  qty_required numeric not null check (qty_required >= 0),
  qty_picked numeric check (qty_picked >= 0),
  serial_number text,
  note text,
  unique (slip_id, line_no)
);

alter table public.stock_request_lines drop constraint if exists stock_request_lines_slip_fk;
alter table public.stock_request_lines add constraint stock_request_lines_slip_fk
  foreign key (picking_slip_id) references public.picking_slips (id) on delete set null;

-- ── Delivery notes: numbers and the Tagex fields ───────────────────────────────
alter table public.deliveries add column if not exists dn_number text;
alter table public.deliveries add column if not exists picking_slip_id uuid references public.picking_slips (id) on delete set null;
alter table public.deliveries add column if not exists client_id uuid references public.clients (id) on delete set null;
alter table public.deliveries add column if not exists receiver_name text;
alter table public.deliveries add column if not exists warehouse_controller text;
alter table public.deliveries add column if not exists transfer_ref text;   -- the stock system's transfer reference (Tagex: Palladium Transfer Ref)
alter table public.deliveries add column if not exists reprint_count integer not null default 0;
create unique index if not exists deliveries_dn_number_unique on public.deliveries (company_id, dn_number) where dn_number is not null;

alter table public.delivery_items add column if not exists line_no integer;
alter table public.delivery_items add column if not exists stock_item_id uuid references public.stock_items (id) on delete set null;
alter table public.delivery_items add column if not exists code text;
alter table public.delivery_items add column if not exists unit text;
alter table public.delivery_items add column if not exists category text;
alter table public.delivery_items add column if not exists serial_number text;
alter table public.delivery_items add column if not exists unit_cost numeric;   -- snapshotted at issue time
alter table public.delivery_items add column if not exists variance_note text;

-- ── Security: Tagex module keys, deny by default, no deletes ─────────────────────
do $$
declare
  t text; module text;
  pairs text[][] := array[
    array['stock_items', 'stock_items'],
    array['stock_requests', 'stock_requests'],
    array['stock_request_lines', 'stock_request_items'],
    array['picking_slips', 'picking_slips'],
    array['picking_slip_lines', 'picking_slip_items']
  ];
  i int;
begin
  for i in 1 .. array_length(pairs, 1) loop
    t := pairs[i][1]; module := pairs[i][2];
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using (public.can_do(company_id, %2$L, ''view''))', t, module);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.can_do(company_id, %2$L, ''create''))', t, module);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('create policy %1$s_update on public.%1$s for update using (public.can_do(company_id, %2$L, ''edit'')) with check (public.can_do(company_id, %2$L, ''edit''))', t, module);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
  end loop;
end $$;
-- Stock items are retired (status Obsolete), never deleted: old requests and notes still name them.
