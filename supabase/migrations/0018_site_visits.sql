-- SYNxCRO: O&M phase 1. Site visits on a calendar, technicians, and who sees what.
-- Follows the Tagex O&M scheduler (C:\Projects\om-jc-logistics, public/js/mod-scheduler.js). Run once after 0017.
--
--   A job card (public.jobs) is the job; a SITE VISIT is a time on site against it, with technicians.
--   Statuses (Tagex): Draft, Scheduled, Confirmed, In Progress, Completed, Cancelled, Rescheduled.
--   Priorities: Low, Normal, High, Urgent. Types: the Tagex visit types.
--   A technician on two active visits (Scheduled, Confirmed, In Progress) at the same time is a double booking; the app
--   refuses it unless someone gives a reason, which is kept on the visit.
--   Record scope: an access level whose site_visits rule says "Assigned Only" (or "Own Records Only") sees only the visits
--   it is on (or made); on plain roles the "field" role is Assigned Only. Enforced here, in row-level security.
--   Existing jobs with a date become one visit each, so the calendar starts with what was scheduled.

create table if not exists public.site_visits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  visit_type text not null default 'Maintenance' check (visit_type in (
    'Reactive', 'Preventative', 'Project', 'Maintenance', 'Repair', 'Inspection', 'Testing', 'Replacement',
    'Renovation', 'Upgrade', 'Cleaning', 'Installation', 'SSEG', 'Residential', 'De-Commissioning', 'Other')),
  priority text not null default 'Normal' check (priority in ('Low', 'Normal', 'High', 'Urgent')),
  status text not null default 'Scheduled' check (status in ('Draft', 'Scheduled', 'Confirmed', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled')),
  notes text,
  work_done text,                          -- what was found and done, written when it is completed
  conflict_reason text,                    -- why it was booked although a technician was double-booked
  cancel_reason text,
  created_by_email text,
  created_by_name text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  completed_by text,
  check (ends_at > starts_at)
);
create index if not exists site_visits_company_time on public.site_visits (company_id, starts_at);
create index if not exists site_visits_job on public.site_visits (job_id);

create table if not exists public.visit_technicians (
  visit_id uuid not null references public.site_visits (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text,
  email text,
  primary key (visit_id, user_id)
);
create index if not exists visit_technicians_user on public.visit_technicians (user_id);

-- ── The company's people, for choosing technicians ─────────────────────────
-- auth.users is not readable from the app, so names and emails come through here, for members of the company only.
create or replace function public.company_people(cid uuid)
returns table (user_id uuid, name text, email text, role text)
language sql stable security definer set search_path = public as $$
  select m.user_id, coalesce(nullif(trim(m.full_name), ''), u.email)::text, u.email::text, coalesce(m.role_label, m.role)::text
  from public.memberships m join auth.users u on u.id = m.user_id
  where m.company_id = cid and public.is_member(cid)
  order by 2;
$$;
revoke all on function public.company_people(uuid) from public;
grant execute on function public.company_people(uuid) to authenticated;

-- ── Record scope for visits ────────────────────────────────────────────────
create or replace function public.visit_scope(cid uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when m.permissions is not null then coalesce(m.permissions -> 'site_visits' ->> 'scope', 'All Records')
      when m.role = 'field' then 'Assigned Only'
      else 'All Records' end
    from public.memberships m where m.company_id = cid and m.user_id = auth.uid() limit 1
  ), 'None');
$$;

create or replace function public.visit_visible(v public.site_visits) returns boolean language sql stable security definer set search_path = public as $$
  select case public.visit_scope(v.company_id)
    when 'All Records' then true
    when 'Assigned Only' then exists (select 1 from public.visit_technicians t where t.visit_id = v.id and t.user_id = auth.uid())
    when 'Own Records Only' then lower(coalesce(v.created_by_email, '')) = lower(coalesce((select email from auth.users where id = auth.uid()), '-'))
      or exists (select 1 from public.visit_technicians t where t.visit_id = v.id and t.user_id = auth.uid())
    else false end;
$$;

alter table public.site_visits enable row level security;
drop policy if exists site_visits_read on public.site_visits;
create policy site_visits_read on public.site_visits for select
  using (public.can_do(company_id, 'site_visits', 'view') and public.visit_visible(site_visits));
drop policy if exists site_visits_insert on public.site_visits;
create policy site_visits_insert on public.site_visits for insert with check (public.can_do(company_id, 'site_visits', 'create'));
drop policy if exists site_visits_update on public.site_visits;
create policy site_visits_update on public.site_visits for update
  using (public.can_do(company_id, 'site_visits', 'edit') and public.visit_visible(site_visits))
  with check (public.can_do(company_id, 'site_visits', 'edit'));
drop policy if exists site_visits_delete on public.site_visits;
create policy site_visits_delete on public.site_visits for delete using (false);   -- cancelled, never deleted

alter table public.visit_technicians enable row level security;
drop policy if exists visit_technicians_read on public.visit_technicians;
create policy visit_technicians_read on public.visit_technicians for select using (public.can_do(company_id, 'site_visits', 'view'));
drop policy if exists visit_technicians_insert on public.visit_technicians;
create policy visit_technicians_insert on public.visit_technicians for insert
  with check (public.can_do(company_id, 'site_visits', 'create') or public.can_do(company_id, 'site_visits', 'edit'));
drop policy if exists visit_technicians_update on public.visit_technicians;
create policy visit_technicians_update on public.visit_technicians for update
  using (public.can_do(company_id, 'site_visits', 'edit')) with check (public.can_do(company_id, 'site_visits', 'edit'));
-- Taking a technician off a visit removes the assignment row; the visit itself is never deleted.
drop policy if exists visit_technicians_delete on public.visit_technicians;
create policy visit_technicians_delete on public.visit_technicians for delete using (public.can_do(company_id, 'site_visits', 'edit'));

-- ── Existing scheduled jobs become visits ──────────────────────────────────
-- A job with a date gets one visit: its start time (08:00 if none) for two hours, its crew kept in the notes.
insert into public.site_visits (company_id, job_id, starts_at, ends_at, visit_type, status, notes, created_by_name)
select j.company_id, j.id,
       ((j.scheduled_date + coalesce(j.start_time, time '08:00')) at time zone 'Africa/Johannesburg'),
       ((j.scheduled_date + coalesce(j.start_time, time '08:00')) at time zone 'Africa/Johannesburg') + interval '2 hours',
       case j.job_type when 'residential' then 'Residential' else 'Maintenance' end,
       case j.status when 'in_progress' then 'In Progress' when 'done' then 'Completed' when 'cancelled' then 'Cancelled' else 'Scheduled' end,
       nullif(concat_ws(E'\n', case when j.crew is not null then 'Crew: ' || j.crew end, j.notes), ''),
       'Moved from the old schedule'
from public.jobs j
where j.scheduled_date is not null
  and not exists (select 1 from public.site_visits v where v.job_id = j.id);
