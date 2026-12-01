-- SYNxCRO: BOM phase 4a. Project costing: what a job card was budgeted, what was quoted to the client, and what it has
-- cost. Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/projectcosting.js). Run once after 0015.
--
--   The money is kept apart from the job card, in its own tables, under the Tagex key "project_costing": seeing jobs
--   does not show what they cost, and nobody holds the key until it is ticked on their access level.
--   job_costing        one row per job card: budget and the client's quote (project value), ex VAT.
--   job_cost_entries   other costs, entered on the costing page: Labour, Transport, Accommodation, Rental, Other, each
--                      dated, described, ex VAT. Voided with a reason, never deleted.
--   Materials are not entered: they come from the job's BOMs (stock at its cost + purchases at the chosen price),
--   less stock returns received back on the shelf. Worked out in lib/finance/costing.ts.

create table if not exists public.job_costing (
  job_id uuid primary key references public.jobs (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  budget numeric check (budget is null or (budget >= 0 and budget < 1e10)),
  project_value numeric check (project_value is null or (project_value >= 0 and project_value < 1e10)),
  notes text,
  updated_by text,
  updated_at timestamptz not null default now()
);
create index if not exists job_costing_company on public.job_costing (company_id);

create table if not exists public.job_cost_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  cost_date date not null default ((now() at time zone 'Africa/Johannesburg')::date),
  category text not null check (category in ('Labour', 'Transport', 'Accommodation', 'Rental', 'Other')),
  description text not null,
  amount numeric not null check (amount >= 0 and amount < 1e10),     -- ex VAT
  entered_by text,
  created_at timestamptz not null default now(),
  voided boolean not null default false,
  void_reason text,
  voided_by text,
  voided_at timestamptz
);
create index if not exists job_cost_entries_job on public.job_cost_entries (job_id);
create index if not exists job_cost_entries_company on public.job_cost_entries (company_id);

-- Who may see and set costs. With access levels (Tagex-style permissions) it is the "project_costing" key; a company on
-- plain roles gives it to owners and office staff only (can_do alone would let every member read the money).
create or replace function public.costing_can(cid uuid, op text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when m.permissions is not null then public.can_do(cid, 'project_costing', op) else m.role in ('owner', 'office') end
    from public.memberships m where m.company_id = cid and m.user_id = auth.uid() limit 1
  ), false);
$$;

do $$
declare t text;
begin
  foreach t in array array['job_costing', 'job_cost_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using (public.costing_can(company_id, ''view''))', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.costing_can(company_id, ''edit''))', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('create policy %1$s_update on public.%1$s for update using (public.costing_can(company_id, ''edit'')) with check (public.costing_can(company_id, ''edit''))', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_delete on public.%1$s for delete using (false)', t);
  end loop;
end $$;
