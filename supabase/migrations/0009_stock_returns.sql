-- SYNxCRO: stock returns, stock that comes back from site against a delivery note (SRN-2026-50001).
-- Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/stockreturn.js). Run once in Supabase after 0008.
--
--   1. RAISED against a delivery note that reached site (Delivered, Partially Delivered, Closed), each line for no
--      more than is left to return on it. A reason and who brought it back are required. Status Submitted.
--   2. RECEIVED by someone other than whoever raised it: every line counted (0 allowed, never more than was said),
--      its condition and where it goes. Only Good stock goes Back to Stock; that is the credit, at the note's unit cost.
--   3. CLOSED once booked into the stock system, with its reference.
--   4. CANCELLED only while Submitted, by whoever raised it or an Admin, with a reason. Never deleted.

-- ── Numbers: SRN joins SR, PS, DN and JC ───────────────────────────────────
alter table public.doc_number_settings drop constraint if exists doc_number_settings_doc_type_check;
alter table public.doc_number_settings add constraint doc_number_settings_doc_type_check check (doc_type in ('SR', 'PS', 'DN', 'JC', 'SRN'));
alter table public.doc_counters drop constraint if exists doc_counters_doc_type_check;
alter table public.doc_counters add constraint doc_counters_doc_type_check check (doc_type in ('SR', 'PS', 'DN', 'JC', 'SRN'));

create or replace function public.next_doc_number(cid uuid, p_type text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  per text;
  start_n integer;
  n integer;
begin
  if p_type not in ('SR', 'PS', 'DN', 'JC', 'SRN') then raise exception 'Unknown document type %', p_type; end if;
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

-- ── Tables ─────────────────────────────────────────────────────────────────
create table if not exists public.stock_returns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  number text not null,
  status text not null default 'Submitted' check (status in ('Submitted', 'Received', 'Closed', 'Cancelled')),
  delivery_id uuid not null references public.deliveries (id) on delete restrict,
  dn_number text,
  job_id uuid references public.jobs (id) on delete set null,
  client_id uuid references public.clients (id) on delete set null,
  site_name text,
  reason text not null check (reason in ('Not Used / Excess', 'Wrong Item', 'Damaged', 'Faulty / Warranty', 'Job Cancelled', 'Other')),
  returned_by text not null,
  notes text,
  raised_by_email text not null,
  raised_by_name text,
  submitted_at timestamptz not null default now(),
  received_by_email text,
  received_by_name text,
  received_at timestamptz,
  credit_value numeric not null default 0,
  stock_ref text,              -- the reference the return was booked into the stock system under
  closed_by text,
  closed_at timestamptz,
  cancel_reason text,
  log text,
  created_at timestamptz not null default now()
);
create unique index if not exists stock_returns_number_unique on public.stock_returns (company_id, number);
create index if not exists stock_returns_delivery on public.stock_returns (delivery_id);
create index if not exists stock_returns_company_status on public.stock_returns (company_id, status);

create table if not exists public.stock_return_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  return_id uuid not null references public.stock_returns (id) on delete restrict,
  delivery_item_id uuid not null references public.delivery_items (id) on delete restrict,
  line_no integer not null,
  stock_item_id uuid references public.stock_items (id) on delete set null,
  code text,
  description text not null,
  unit text,
  serial_number text,
  qty_delivered numeric not null,
  qty_returned numeric not null check (qty_returned > 0),
  qty_received numeric check (qty_received >= 0),          -- blank until the warehouse counts it; 0 is an answer
  unit_cost numeric,
  condition text check (condition is null or condition in ('Good', 'Damaged', 'Faulty')),
  disposition text check (disposition is null or disposition in ('Back to Stock', 'Quarantine', 'Supplier / RMA', 'Scrap')),
  credit_value numeric not null default 0,
  line_note text,
  created_at timestamptz not null default now()
);
create index if not exists stock_return_lines_return on public.stock_return_lines (return_id);
create index if not exists stock_return_lines_item on public.stock_return_lines (delivery_item_id);

-- ── Security: Tagex module keys; nothing is deleted ────────────────────────
do $$
declare
  t text; module text;
  pairs text[][] := array[
    array['stock_returns', 'stock_returns'],
    array['stock_return_lines', 'stock_return_lines']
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
