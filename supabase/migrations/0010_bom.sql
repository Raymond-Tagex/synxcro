-- SYNxCRO: BOM phase 1. What a counted stock request leaves to be bought, the suppliers who quote on it,
-- and which price each line will be bought at. Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/bom.js).
-- Run once in Supabase after 0009.
--
--   A BOM is built from ONE stock request the warehouse has counted (Checked, or Converted To Picking Slip), and a
--   request has at most one BOM standing (Cancelled ones aside). Its lines copy the request: the quantity asked for
--   and the warehouse's count. From stock = the smaller of the two; to order = the rest. The warehouse unit cost is
--   a snapshot from the stock list when the line is made, so a later cost import does not move a priced BOM.
--   Service lines (labour, travel, professional services) have no stock and are all bought.
--
--   A supplier quotes on a BOM once (one quote standing per supplier per BOM), pricing lines per unit, EX VAT.
--   Each line's chosen quote line says which price it is bought at. Withdrawn is a quote's cancel; nothing is deleted.
--
--   Statuses for later phases are allowed now (Awaiting Approval, Approved) so phase 2 needs no status change.

-- ── Numbers: BOM-2026-50001 ────────────────────────────────────────────────
alter table public.doc_number_settings drop constraint if exists doc_number_settings_doc_type_check;
alter table public.doc_number_settings add constraint doc_number_settings_doc_type_check check (doc_type in ('SR', 'PS', 'DN', 'JC', 'SRN', 'BOM'));
alter table public.doc_counters drop constraint if exists doc_counters_doc_type_check;
alter table public.doc_counters add constraint doc_counters_doc_type_check check (doc_type in ('SR', 'PS', 'DN', 'JC', 'SRN', 'BOM'));

create or replace function public.next_doc_number(cid uuid, p_type text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  per text;
  start_n integer;
  n integer;
begin
  if p_type not in ('SR', 'PS', 'DN', 'JC', 'SRN', 'BOM') then raise exception 'Unknown document type %', p_type; end if;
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

-- ── Suppliers ──────────────────────────────────────────────────────────────
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null,
  code text,                     -- a short code, for purchase order numbers later (PO-...-ABC)
  contact_name text,
  email text,
  phone text,
  vat_number text,
  address text,
  notes text,
  active boolean not null default true,      -- retired, never deleted: old quotes still name them
  created_at timestamptz not null default now()
);
create unique index if not exists suppliers_name_unique on public.suppliers (company_id, lower(name));
create unique index if not exists suppliers_code_unique on public.suppliers (company_id, upper(code)) where code is not null;

-- ── BOMs ───────────────────────────────────────────────────────────────────
create table if not exists public.boms (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  number text not null,
  status text not null default 'Draft' check (status in ('Draft', 'Quoting', 'Awaiting Approval', 'Approved', 'Cancelled')),
  request_id uuid not null references public.stock_requests (id) on delete restrict,
  request_number text,
  job_id uuid references public.jobs (id) on delete set null,
  site_name text,
  title text,
  vat_rate numeric not null default 0.15 check (vat_rate >= 0 and vat_rate < 1),
  notes text,
  created_by_email text not null,
  created_by_name text,
  created_at timestamptz not null default now(),
  cancel_reason text,
  log text
);
create unique index if not exists boms_number_unique on public.boms (company_id, number);
-- One BOM standing per request: a rejected or wrong one is revised or cancelled, never doubled.
create unique index if not exists boms_one_per_request on public.boms (request_id) where status <> 'Cancelled';

create table if not exists public.bom_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  bom_id uuid not null references public.boms (id) on delete restrict,
  line_no integer not null,
  request_line_id uuid references public.stock_request_lines (id) on delete set null,   -- blank on a line added by hand
  stock_item_id uuid references public.stock_items (id) on delete set null,
  code text,
  description text not null,
  unit text,
  category text,
  line_type text not null default 'Stock' check (line_type in ('Stock', 'Service')),
  qty_required numeric not null check (qty_required >= 0),
  qty_warehouse numeric check (qty_warehouse >= 0),          -- the warehouse's count, copied from the request line
  warehouse_unit_cost numeric check (warehouse_unit_cost >= 0),   -- snapshot from the stock list when the line was made
  chosen_quote_line_id uuid,                                 -- the price it will be bought at (fk below)
  note text,
  created_at timestamptz not null default now(),
  unique (bom_id, line_no)
);
create index if not exists bom_lines_bom on public.bom_lines (bom_id);

-- ── Supplier quotes ────────────────────────────────────────────────────────
create table if not exists public.supplier_quotes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  bom_id uuid not null references public.boms (id) on delete restrict,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  supplier_name text not null,          -- copied from the supplier when the quote is made
  status text not null default 'Received' check (status in ('Received', 'Withdrawn')),
  quote_ref text,
  quote_date date,
  valid_until date,
  notes text,
  created_by_email text,
  created_at timestamptz not null default now(),
  withdrawn_reason text
);
create unique index if not exists supplier_quotes_one_per_supplier on public.supplier_quotes (bom_id, supplier_id) where status <> 'Withdrawn';
create index if not exists supplier_quotes_bom on public.supplier_quotes (bom_id);

create table if not exists public.quote_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  quote_id uuid not null references public.supplier_quotes (id) on delete restrict,
  bom_line_id uuid not null references public.bom_lines (id) on delete restrict,
  unit_price numeric not null check (unit_price >= 0),     -- per unit, EX VAT
  lead_time_days integer check (lead_time_days >= 0),
  note text,
  unique (quote_id, bom_line_id)
);
create index if not exists quote_lines_line on public.quote_lines (bom_line_id);

alter table public.bom_lines drop constraint if exists bom_lines_chosen_fk;
alter table public.bom_lines add constraint bom_lines_chosen_fk foreign key (chosen_quote_line_id) references public.quote_lines (id) on delete set null;

-- ── Security: Tagex module keys; nothing is deleted ────────────────────────
do $$
declare
  t text; module text;
  pairs text[][] := array[
    array['suppliers', 'suppliers'],
    array['boms', 'tagex_bom'],
    array['bom_lines', 'tagex_bom_lines'],
    array['supplier_quotes', 'supplier_quotes'],
    array['quote_lines', 'quote_lines']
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
    execute format('create policy %1$s_delete on public.%1$s for delete using (false)', t);
  end loop;
end $$;
