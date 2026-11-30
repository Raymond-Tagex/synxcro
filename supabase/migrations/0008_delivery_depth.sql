-- SYNxCRO: delivery notes to the depth of the Tagex delivery app (C:\Projects\dl-deploy, mod-delivery.js).
-- Run once in Supabase after 0007.
--
--   Statuses     Draft, Ready for Delivery, Out for Delivery, Delivered, Partially Delivered, Rejected,
--                Cancelled, Closed. The old lower-case values are carried over.
--   Signatures   one per role: Warehouse (who issued the stock), Driver (takes it out), Site Installer
--                (what arrived). A replaced signature is kept, marked replaced, never deleted.
--   Variance     per line: what arrived, a reason when it differs from what was sent, and a note.
--   Close        once all three have signed; an Admin may close without one, with a reason kept on the note.
--   Cancel       a status with a reason, never a deletion.

-- ── Statuses ───────────────────────────────────────────────────────────────
alter table public.deliveries drop constraint if exists deliveries_status_check;
update public.deliveries set status = case status
  when 'pending' then 'Ready for Delivery'
  when 'dispatched' then 'Out for Delivery'
  when 'partial' then 'Partially Delivered'
  when 'delivered' then 'Delivered'
  when 'failed' then 'Rejected'
  else status end;
alter table public.deliveries alter column status set default 'Ready for Delivery';
alter table public.deliveries add constraint deliveries_status_check check (status in (
  'Draft', 'Ready for Delivery', 'Out for Delivery', 'Delivered', 'Partially Delivered', 'Rejected', 'Cancelled', 'Closed'));

alter table public.deliveries add column if not exists vehicle_reg text;
alter table public.deliveries add column if not exists driver_phone text;
alter table public.deliveries add column if not exists received_date date;
alter table public.deliveries add column if not exists closed_at timestamptz;
alter table public.deliveries add column if not exists closed_by text;
alter table public.deliveries add column if not exists close_override_reason text;   -- set only when closed without every signature
alter table public.deliveries add column if not exists cancelled_at timestamptz;
alter table public.deliveries add column if not exists cancel_reason text;

-- ── Line variance ──────────────────────────────────────────────────────────
alter table public.delivery_items add column if not exists variance_reason text;
alter table public.delivery_items drop constraint if exists delivery_items_variance_reason_check;
alter table public.delivery_items add constraint delivery_items_variance_reason_check
  check (variance_reason is null or variance_reason in ('Short', 'Damaged', 'Incorrect Item', 'Not Required', 'Other'));

-- ── Signatures by role ─────────────────────────────────────────────────────
-- A delivery had one sign-off. It now has one per role; the existing ones were the site's.
alter table public.signoffs drop constraint if exists signoffs_delivery_id_key;
alter table public.signoffs add column if not exists role text not null default 'Site Installer';
alter table public.signoffs drop constraint if exists signoffs_role_check;
alter table public.signoffs add constraint signoffs_role_check check (role in ('Warehouse', 'Driver', 'Site Installer'));
alter table public.signoffs add column if not exists company text;
alter table public.signoffs add column if not exists position text;
alter table public.signoffs add column if not exists vehicle_reg text;
alter table public.signoffs add column if not exists declaration text;
alter table public.signoffs add column if not exists replaced_at timestamptz;
alter table public.signoffs add column if not exists replaced_reason text;
create unique index if not exists signoffs_one_per_role on public.signoffs (delivery_id, role) where replaced_at is null;
create index if not exists signoffs_delivery on public.signoffs (delivery_id);

-- Marking a signature replaced is an update: allow it for anyone who may edit delivery notes
-- (the app only offers it to an Admin).
drop policy if exists signoffs_update on public.signoffs;
create policy signoffs_update on public.signoffs for update
  using (public.can_do(company_id, 'signatures', 'edit') or public.can_do(company_id, 'delivery_notes', 'edit'))
  with check (public.can_do(company_id, 'signatures', 'edit') or public.can_do(company_id, 'delivery_notes', 'edit'));
