-- SYNxCRO: O&M phase 2. Service tickets, as in the Tagex O&M platform (C:\Projects\om-jc-logistics, reference only).
--
--   A ticket is one reported fault: the layer between a job card (the installation) and a site visit (one trip to it).
--   One job card has many tickets; one ticket has many visits. Numbered TKT-2026-0001 by next_doc_number().
--   Statuses: New -> Assigned -> In Progress -> Awaiting Spares / Awaiting Client -> Visit Scheduled ->
--   Second Visit Required / Scheduled -> Resolved -> Monitoring -> Closed (or Cancelled, with a reason). Never deleted.
--   Monitoring needs who is watching and an end date that has not passed (Tagex guards.js). Resolved and Closed need
--   the resolution. Every change is written to ticket_events.
--   Money (Cost Recoverable and the ticket's cost) lives in ticket_costs, readable only by people whose access level
--   does not deny "Cost Recoverable" on tickets and who are not on the plain field role (Tagex: technicians may
--   neither read nor write it; warehouse may not read it).

-- ── Numbers: TKT-2026-0001 ─────────────────────────────────────────────────
alter table public.doc_number_settings drop constraint if exists doc_number_settings_doc_type_check;
alter table public.doc_number_settings add constraint doc_number_settings_doc_type_check check (doc_type in ('SR', 'PS', 'DN', 'JC', 'SRN', 'BOM', 'TKT'));
alter table public.doc_counters drop constraint if exists doc_counters_doc_type_check;
alter table public.doc_counters add constraint doc_counters_doc_type_check check (doc_type in ('SR', 'PS', 'DN', 'JC', 'SRN', 'BOM', 'TKT'));

create or replace function public.next_doc_number(cid uuid, p_type text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  per text;
  start_n integer;
  n integer;
begin
  if p_type not in ('SR', 'PS', 'DN', 'JC', 'SRN', 'BOM', 'TKT') then raise exception 'Unknown document type %', p_type; end if;
  if auth.uid() is not null and not public.is_member(cid) then raise exception 'Not allowed'; end if;
  per := case when p_type = 'DN' then to_char(today, 'YYYYMMDD') else to_char(today, 'YYYY') end;
  select s.start_at into start_n from public.doc_number_settings s where s.company_id = cid and s.doc_type = p_type;
  start_n := coalesce(start_n, case when p_type = 'DN' then 501 when p_type = 'TKT' then 1 else 50001 end);

  insert into public.doc_counters as c (company_id, doc_type, period, last_value)
  values (cid, p_type, per, start_n)
  on conflict (company_id, doc_type, period)
  do update set last_value = greatest(c.last_value + 1, start_n)
  returning c.last_value into n;

  return case
    when p_type = 'DN' then 'DN-' || per || '-' || lpad(n::text, 3, '0')
    when p_type = 'TKT' then 'TKT-' || per || '-' || lpad(n::text, 4, '0')
    else p_type || '-' || per || '-' || lpad(n::text, 5, '0')
  end;
end $$;
revoke all on function public.next_doc_number(uuid, text) from public;
grant execute on function public.next_doc_number(uuid, text) to authenticated, service_role;

-- ── Tickets ────────────────────────────────────────────────────────────────
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  ticket_ref text not null,
  job_id uuid references public.jobs (id),                  -- the installation; may be attached later
  channel text check (channel in ('WhatsApp', 'Email', 'Phone Call', 'Site Walk-in', 'Portal / Monitoring Alarm', 'Internal')),
  channel_detail text,                                      -- the number, address or alarm it came from
  reported_by text,
  reported_at timestamptz not null default now(),
  contact_number text,
  category text not null check (category in ('Inverter Fault', 'Battery Fault', 'Grid / Eskom Fault', 'Solar Production Issue',
    'Communication Failure', 'Monitoring Offline', 'Preventative Maintenance', 'Emergency Callout', 'Warranty Claim', 'General Support')),
  subject text not null,
  description text,
  asset text,                                               -- the equipment at fault (e.g. inverter 2)
  error_code text,
  priority text not null default 'Normal' check (priority in ('Low', 'Normal', 'High', 'Urgent')),
  status text not null default 'New' check (status in ('New', 'Assigned', 'In Progress', 'Awaiting Spares', 'Awaiting Client',
    'Visit Scheduled', 'Second Visit Required', 'Second Visit Scheduled', 'Resolved', 'Monitoring', 'Closed', 'Cancelled')),
  assigned_to uuid references auth.users (id),
  assigned_name text,
  resolution text,
  resolved_at timestamptz,
  closed_at timestamptz,
  monitored_by text,
  monitoring_ends date,
  cancel_reason text,
  created_by_email text,
  created_by_name text,
  created_at timestamptz not null default now(),
  constraint tickets_monitoring_needs_who check (status <> 'Monitoring' or (monitored_by is not null and monitoring_ends is not null)),
  constraint tickets_done_needs_resolution check (status not in ('Resolved', 'Monitoring', 'Closed') or coalesce(length(trim(resolution)), 0) > 0),
  constraint tickets_cancel_needs_reason check (status <> 'Cancelled' or coalesce(length(trim(cancel_reason)), 0) > 0)
);
create unique index if not exists tickets_ref_unique on public.tickets (company_id, ticket_ref);
create index if not exists tickets_company_status on public.tickets (company_id, status, created_at desc);
create index if not exists tickets_job on public.tickets (job_id);

-- A visit may be booked for a ticket (one ticket, many visits).
alter table public.site_visits add column if not exists ticket_id uuid references public.tickets (id);
create index if not exists site_visits_ticket on public.site_visits (ticket_id);

-- What happened to a ticket, in order: logged, status changes, notes, visits booked. Written, never edited.
create table if not exists public.ticket_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  ticket_id uuid not null references public.tickets (id),
  kind text not null check (kind in ('Logged', 'Status', 'Note', 'Visit', 'Details', 'Cost')),
  text text not null,
  from_status text,
  to_status text,
  by_name text,
  by_email text,
  created_at timestamptz not null default now()
);
create index if not exists ticket_events_ticket on public.ticket_events (ticket_id, created_at);

-- Money on a ticket: whether the client pays and what it cost. Kept apart so RLS can hide it from technicians.
create table if not exists public.ticket_costs (
  ticket_id uuid primary key references public.tickets (id),
  company_id uuid not null references public.companies (id) on delete cascade,
  cost_recoverable boolean not null default false,
  cost numeric(14, 2) check (cost is null or cost >= 0),
  updated_by text,
  updated_at timestamptz not null default now()
);

-- May this person see and set a ticket's money? Tagex: denied with "Cost Recoverable" (deny_read) on tickets;
-- on plain roles, the field role may not.
create or replace function public.ticket_cost_can(cid uuid, op text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when m.permissions is not null then
        public.can_do(cid, 'tickets', case when op = 'view' then 'view' else 'edit' end)
        and not coalesce((m.permissions -> 'tickets' -> 'fields' -> 'deny_read') ? 'Cost Recoverable', false)
        and (op = 'view' or not coalesce((m.permissions -> 'tickets' -> 'fields' -> 'deny_write') ? 'Cost Recoverable', false))
      else m.role in ('owner', 'office') end
    from public.memberships m where m.company_id = cid and m.user_id = auth.uid() limit 1
  ), false);
$$;

alter table public.tickets enable row level security;
drop policy if exists tickets_read on public.tickets;
create policy tickets_read on public.tickets for select using (public.can_do(company_id, 'tickets', 'view'));
drop policy if exists tickets_insert on public.tickets;
create policy tickets_insert on public.tickets for insert with check (public.can_do(company_id, 'tickets', 'create'));
drop policy if exists tickets_update on public.tickets;
create policy tickets_update on public.tickets for update
  using (public.can_do(company_id, 'tickets', 'edit')) with check (public.can_do(company_id, 'tickets', 'edit'));
drop policy if exists tickets_delete on public.tickets;
create policy tickets_delete on public.tickets for delete using (false);     -- cancelled, never deleted

alter table public.ticket_events enable row level security;
drop policy if exists ticket_events_read on public.ticket_events;
create policy ticket_events_read on public.ticket_events for select using (public.can_do(company_id, 'tickets', 'view'));
drop policy if exists ticket_events_insert on public.ticket_events;
create policy ticket_events_insert on public.ticket_events for insert
  with check (public.can_do(company_id, 'tickets', 'create') or public.can_do(company_id, 'tickets', 'edit'));
drop policy if exists ticket_events_update on public.ticket_events;
create policy ticket_events_update on public.ticket_events for update using (false);
drop policy if exists ticket_events_delete on public.ticket_events;
create policy ticket_events_delete on public.ticket_events for delete using (false);

alter table public.ticket_costs enable row level security;
drop policy if exists ticket_costs_read on public.ticket_costs;
create policy ticket_costs_read on public.ticket_costs for select using (public.ticket_cost_can(company_id, 'view'));
drop policy if exists ticket_costs_insert on public.ticket_costs;
create policy ticket_costs_insert on public.ticket_costs for insert with check (public.ticket_cost_can(company_id, 'edit'));
drop policy if exists ticket_costs_update on public.ticket_costs;
create policy ticket_costs_update on public.ticket_costs for update
  using (public.ticket_cost_can(company_id, 'edit')) with check (public.ticket_cost_can(company_id, 'edit'));
drop policy if exists ticket_costs_delete on public.ticket_costs;
create policy ticket_costs_delete on public.ticket_costs for delete using (false);
