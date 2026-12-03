-- Spares on service tickets and visits (Tagex O&M "Ticket Spares").
-- A spare line belongs to a ticket and, once a visit is booked, to the trip that takes it. Lines are sent to the
-- warehouse as an ordinary stock request (SR -> PS -> DN), so what was issued is read from the picking slip, never
-- typed twice. The technician records what was fitted (0 is an answer; blank means not recorded yet).
-- Nothing is deleted: a line is taken off with a reason.

create table if not exists public.ticket_spares (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  ticket_id uuid not null references public.tickets (id),
  visit_id uuid references public.site_visits (id),
  stock_item_id uuid references public.stock_items (id) on delete set null,
  code text,
  description text not null,
  unit text,
  qty_requested numeric not null check (qty_requested > 0),
  request_line_id uuid references public.stock_request_lines (id),   -- set by the server when sent to the warehouse
  qty_fitted numeric check (qty_fitted >= 0),
  fitted_by text,
  fitted_at timestamptz,
  note text,
  removed boolean not null default false,
  removed_reason text,
  removed_by text,
  created_by_name text,
  created_by_email text,
  created_at timestamptz not null default now(),
  constraint ticket_spares_removed_needs_reason check (not removed or coalesce(length(trim(removed_reason)), 0) > 0)
);
create index if not exists ticket_spares_ticket on public.ticket_spares (ticket_id);
create index if not exists ticket_spares_visit on public.ticket_spares (visit_id);
create index if not exists ticket_spares_request_line on public.ticket_spares (request_line_id);

-- The stock request raised for a ticket's spares points back at it.
alter table public.stock_requests add column if not exists ticket_id uuid references public.tickets (id);
create index if not exists stock_requests_ticket on public.stock_requests (ticket_id);

-- The ticket history gains a "Spares" kind.
alter table public.ticket_events drop constraint if exists ticket_events_kind_check;
alter table public.ticket_events add constraint ticket_events_kind_check
  check (kind in ('Logged', 'Status', 'Note', 'Visit', 'Details', 'Cost', 'Spares'));

-- Governed by the tickets permission, as in Tagex (one key for the ticket and its spares).
alter table public.ticket_spares enable row level security;
drop policy if exists ticket_spares_read on public.ticket_spares;
create policy ticket_spares_read on public.ticket_spares for select using (public.can_do(company_id, 'tickets', 'view'));
drop policy if exists ticket_spares_insert on public.ticket_spares;
create policy ticket_spares_insert on public.ticket_spares for insert
  with check (public.can_do(company_id, 'tickets', 'create') or public.can_do(company_id, 'tickets', 'edit'));
drop policy if exists ticket_spares_update on public.ticket_spares;
create policy ticket_spares_update on public.ticket_spares for update
  using (public.can_do(company_id, 'tickets', 'edit')) with check (public.can_do(company_id, 'tickets', 'edit'));
drop policy if exists ticket_spares_delete on public.ticket_spares;
create policy ticket_spares_delete on public.ticket_spares for delete using (false);   -- taken off with a reason, never deleted
