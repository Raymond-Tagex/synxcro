-- Billing (Paystack). One billing row per company, and a record of every payment attempt.
-- Prices live in code (lib/billing/plans.ts); this stores where each company stands.
-- A company is paid up to max(trial_ends, paid_until). Seven days after that, it turns read-only: people can still
-- sign in, view, print and export, but can_do / can_edit refuse every write until it is paid. Complimentary companies
-- never lock. Only the server (service role) writes billing; plan and modules on companies are server-owned too.

create table if not exists public.company_billing (
  company_id uuid primary key references public.companies (id) on delete cascade,
  plan text not null default 'starter' check (plan in ('starter', 'pro', 'enterprise')),
  billing_interval text not null default 'monthly' check (billing_interval in ('monthly', 'annual')),
  trial_ends date,
  paid_until date,
  complimentary boolean not null default false,
  discount_pct numeric not null default 0 check (discount_pct >= 0 and discount_pct <= 100),
  discount_until date,
  discount_note text,
  billing_email text,
  updated_at timestamptz not null default now()
);

create table if not exists public.billing_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  reference text not null unique,
  plan text not null check (plan in ('starter', 'pro', 'enterprise')),
  billing_interval text not null check (billing_interval in ('monthly', 'annual')),
  months integer not null check (months > 0),
  subtotal_cents bigint not null check (subtotal_cents >= 0),     -- after discount, before VAT
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  vat_cents bigint not null default 0 check (vat_cents >= 0),
  amount_cents bigint not null check (amount_cents > 0),          -- what Paystack charges
  currency text not null default 'ZAR',
  status text not null default 'pending' check (status in ('pending', 'success', 'failed', 'abandoned')),
  period_from date,
  period_to date,
  paystack_id bigint,
  channel text,
  paid_at timestamptz,
  gateway_message text,
  initiated_by_email text,
  initiated_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists billing_payments_company on public.billing_payments (company_id, created_at desc);

-- The day a company's paid (or trial) time runs out, and whether it is past the 7-day grace.
create or replace function public.billing_locked(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select not b.complimentary
       and greatest(coalesce(b.trial_ends, '-infinity'::date), coalesce(b.paid_until, '-infinity'::date)) + 7
           < (now() at time zone 'Africa/Johannesburg')::date
    from public.company_billing b where b.company_id = cid
  ), false);
$$;

-- Who sees what was paid and may pay: the owner, or an Admin who manages users (directory / Tagex).
create or replace function public.billing_admin(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid() and (m.role = 'owner' or coalesce(m.can_manage_users, false))
  );
$$;

-- Read-only once locked: every write the permission helpers allow is refused. Viewing is never blocked.
create or replace function public.can_do(cid uuid, module text, op text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when op <> 'view' and public.billing_locked(cid) then false
      when m.permissions is not null then coalesce((m.permissions -> module ->> op)::boolean, false)
      when op = 'view' then true
      when op in ('create', 'edit') then m.role in ('owner', 'office', 'field')
      else m.role in ('owner', 'office')
    end
    from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid()
  ), false);
$$;

create or replace function public.can_edit(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not public.billing_locked(cid) and exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = auth.uid() and m.role in ('owner', 'office', 'field')
  );
$$;

-- Plan and modules are what a company pays for: only the server changes them (an owner could otherwise switch
-- them on through the API). The SQL editor (no signed-in role) is not affected.
create or replace function public.companies_guard_billing()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') in ('authenticated', 'anon')
     and (new.plan is distinct from old.plan or new.modules is distinct from old.modules) then
    raise exception 'Plan and modules are changed through billing only.';
  end if;
  return new;
end;
$$;
drop trigger if exists companies_guard_billing on public.companies;
create trigger companies_guard_billing before update on public.companies
  for each row execute function public.companies_guard_billing();

-- A new company starts a 14-day trial.
create or replace function public.companies_start_trial()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.company_billing (company_id, trial_ends)
  values (new.id, (now() at time zone 'Africa/Johannesburg')::date + 14)
  on conflict (company_id) do nothing;
  return new;
end;
$$;
drop trigger if exists companies_start_trial on public.companies;
create trigger companies_start_trial after insert on public.companies
  for each row execute function public.companies_start_trial();

-- Companies already here: a plan by head count and a 14-day trial; Tagex (customer #1) is free until 29 December
-- 2026, then pays the founding-customer price (50% off for 12 months).
insert into public.company_billing (company_id, plan, trial_ends)
select c.id,
  case when n.people <= 10 then 'starter' when n.people <= 30 then 'pro' else 'enterprise' end,
  (now() at time zone 'Africa/Johannesburg')::date + 14
from public.companies c
cross join lateral (select count(*) as people from public.memberships m where m.company_id = c.id) n
on conflict (company_id) do nothing;

update public.company_billing b
set trial_ends = date '2026-12-29', discount_pct = 50, discount_until = date '2027-12-29',
    discount_note = 'Founding customer: 50% off for 12 months', updated_at = now()
from public.companies c
where c.id = b.company_id and (c.identity_provider in ('tagex_iam', 'directory') or c.name ilike 'tagex%');

-- Where the company stands is readable by its members (for the warning banner); payments only by billing admins.
-- Both are written only by the server.
alter table public.company_billing enable row level security;
drop policy if exists company_billing_read on public.company_billing;
create policy company_billing_read on public.company_billing for select using (public.is_member(company_id));
drop policy if exists company_billing_insert on public.company_billing;
create policy company_billing_insert on public.company_billing for insert with check (false);
drop policy if exists company_billing_update on public.company_billing;
create policy company_billing_update on public.company_billing for update using (false);
drop policy if exists company_billing_delete on public.company_billing;
create policy company_billing_delete on public.company_billing for delete using (false);

alter table public.billing_payments enable row level security;
drop policy if exists billing_payments_read on public.billing_payments;
create policy billing_payments_read on public.billing_payments for select using (public.billing_admin(company_id));
drop policy if exists billing_payments_insert on public.billing_payments;
create policy billing_payments_insert on public.billing_payments for insert with check (false);
drop policy if exists billing_payments_update on public.billing_payments;
create policy billing_payments_update on public.billing_payments for update using (false);
drop policy if exists billing_payments_delete on public.billing_payments;
create policy billing_payments_delete on public.billing_payments for delete using (false);
