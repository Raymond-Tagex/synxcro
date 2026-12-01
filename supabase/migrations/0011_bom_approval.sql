-- SYNxCRO: BOM phase 2. Management signs off the quantities, and a second person approves the prices.
-- Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/bom.js: signOffStep, approvalStep). Run once after 0010.
--
--   Draft -> Quoting              QUANTITY SIGN-OFF, by a holder of tagex_bom "approve" (Management). Every line has a
--                                 category, and every line from the request has the warehouse's count.
--   Quoting -> Draft              back for changes, by whoever may edit the BOM. Quotes already in are kept.
--   Quoting -> Awaiting Approval  SUBMIT, by whoever may edit it. Refused while a line to buy has no chosen price.
--   Awaiting Approval -> Approved APPROVE, by a holder of "approve" who did NOT submit it (an Admin included).
--   Awaiting Approval -> Quoting  REJECT, the same people, with a reason; the buyer fixes it and submits again.
--
-- Every step goes through public.bom_step(). It stamps who and when from the signed-in user, never from the browser,
-- and appends to approval_log. A trigger refuses any other change to the status (other than Draft/Quoting -> Cancelled),
-- the stamps or the log. While a BOM is Awaiting Approval, Approved or Cancelled its lines and quotes are locked.

alter table public.boms add column if not exists qty_signed_off_by_email text;
alter table public.boms add column if not exists qty_signed_off_by_name text;
alter table public.boms add column if not exists qty_signed_off_at timestamptz;
alter table public.boms add column if not exists submitted_by_email text;
alter table public.boms add column if not exists submitted_by_name text;
alter table public.boms add column if not exists submitted_at timestamptz;
alter table public.boms add column if not exists approved_by_email text;
alter table public.boms add column if not exists approved_by_name text;
alter table public.boms add column if not exists approved_at timestamptz;
alter table public.boms add column if not exists rejected_by_email text;
alter table public.boms add column if not exists rejected_by_name text;
alter table public.boms add column if not exists rejected_at timestamptz;
alter table public.boms add column if not exists rejection_reason text;
alter table public.boms add column if not exists approval_log text;

-- A BOM that went to Quoting under phase 1 (before sign-off existed) keeps its status; its log says so.
-- Done here, before the guard below exists, which would refuse it.
update public.boms set approval_log = '--- OPENED FOR QUOTES BEFORE QUANTITY SIGN-OFF EXISTED (phase 1) ---'
  where status = 'Quoting' and approval_log is null and qty_signed_off_at is null;

-- ── The one way a BOM moves through sign-off and approval ──────────────────
create or replace function public.bom_step(p_bom uuid, p_action text, p_reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  b public.boms%rowtype;
  me_email text;
  me_name text;
  at_text text := to_char(now() at time zone 'Africa/Johannesburg', 'DD Mon YYYY HH24:MI');
  why text := nullif(trim(coalesce(p_reason, '')), '');
  n int;
  list text;
  next_status text;
  entry text;
begin
  select * into b from public.boms where id = p_bom for update;
  if not found then raise exception 'That BOM was not found.'; end if;
  if not public.is_member(b.company_id) then raise exception 'Not allowed.'; end if;
  select u.email into me_email from auth.users u where u.id = auth.uid();
  select coalesce(nullif(trim(m.full_name), ''), me_email) into me_name
    from public.memberships m where m.company_id = b.company_id and m.user_id = auth.uid() limit 1;
  if me_email is null then raise exception 'Sign in again.'; end if;
  me_name := coalesce(me_name, me_email);

  if p_action = 'signoff' then
    if b.status <> 'Draft' then raise exception '% is %. Quantities are signed off on a Draft.', b.number, b.status; end if;
    if not public.can_do(b.company_id, 'tagex_bom', 'approve') then
      raise exception 'Management (an access level that may approve BOMs) signs off % quantities before quotes are asked for.', b.number;
    end if;
    select count(*), string_agg(line_no::text, ', ' order by line_no) into n, list from public.bom_lines where bom_id = b.id and category is null;
    if n > 0 then raise exception 'Give every line a category first. Without one: line(s) %.', list; end if;
    select count(*), string_agg(line_no::text, ', ' order by line_no) into n, list
      from public.bom_lines where bom_id = b.id and request_line_id is not null and line_type = 'Stock' and qty_warehouse is null;
    if n > 0 then raise exception 'Line(s) % have no warehouse count. The request must be counted before its quantities are signed off.', list; end if;
    next_status := 'Quoting';
    entry := '--- QUANTITIES SIGNED OFF, open for quotes ---' || E'\n' || 'By: ' || me_name || ' on ' || at_text;
    perform set_config('synxcro.bom_step', 'on', true);
    update public.boms set status = next_status, qty_signed_off_by_email = me_email, qty_signed_off_by_name = me_name, qty_signed_off_at = now(),
      approval_log = concat_ws(E'\n\n', nullif(approval_log, ''), entry) where id = b.id;

  elsif p_action = 'back_to_draft' then
    if b.status <> 'Quoting' then raise exception '% is %. Only a BOM out for quotes goes back to Draft.', b.number, b.status; end if;
    if not public.can_do(b.company_id, 'tagex_bom', 'edit') then raise exception 'Your role can''t change BOMs.'; end if;
    next_status := 'Draft';
    entry := '--- BACK TO DRAFT, quantities to be signed off again ---' || E'\n' || 'By: ' || me_name || ' on ' || at_text
      || coalesce(E'\n' || 'Reason: ' || why, '');
    perform set_config('synxcro.bom_step', 'on', true);
    update public.boms set status = next_status, approval_log = concat_ws(E'\n\n', nullif(approval_log, ''), entry) where id = b.id;

  elsif p_action = 'submit' then
    if b.status <> 'Quoting' then raise exception '% is %. A BOM is submitted for approval from Quoting.', b.number, b.status; end if;
    if not public.can_do(b.company_id, 'tagex_bom', 'edit') then raise exception 'Your role can''t submit BOMs.'; end if;
    select count(*) into n from public.bom_lines where bom_id = b.id;
    if n = 0 then raise exception '% has no lines to approve.', b.number; end if;
    -- Only what the shelf does not cover is bought, so only those lines need a supplier.
    select count(*), string_agg(l.line_no::text, ', ' order by l.line_no) into n, list
      from public.bom_lines l
      left join public.quote_lines ql on ql.id = l.chosen_quote_line_id
      left join public.supplier_quotes q on q.id = ql.quote_id
      where l.bom_id = b.id
        and greatest(0, l.qty_required - case when l.line_type = 'Service' then 0 else least(l.qty_required, coalesce(l.qty_warehouse, 0)) end) > 0
        and (ql.id is null or q.status <> 'Received' or ql.bom_line_id <> l.id);
    if n > 0 then raise exception '% line(s) to buy have no supplier chosen (line %). Choose a price for each before submitting.', n, list; end if;
    next_status := 'Awaiting Approval';
    entry := '--- SUBMITTED FOR APPROVAL ---' || E'\n' || 'By: ' || me_name || ' on ' || at_text || coalesce(E'\n' || 'Note: ' || why, '');
    perform set_config('synxcro.bom_step', 'on', true);
    update public.boms set status = next_status, submitted_by_email = me_email, submitted_by_name = me_name, submitted_at = now(),
      approval_log = concat_ws(E'\n\n', nullif(approval_log, ''), entry) where id = b.id;

  elsif p_action in ('approve', 'reject') then
    if not public.can_do(b.company_id, 'tagex_bom', 'approve') then
      raise exception 'Only Management (an access level that may approve BOMs) approves or rejects one.';
    end if;
    if b.status <> 'Awaiting Approval' then raise exception '% is %, not awaiting approval.', b.number, b.status; end if;
    if coalesce(trim(b.submitted_by_email), '') = '' then
      raise exception '% does not say who submitted it, so it cannot be approved. Put it back to Quoting and submit it again.', b.number;
    end if;
    if lower(trim(b.submitted_by_email)) = lower(trim(me_email)) then
      raise exception 'You submitted %; somebody else must approve or reject it.', b.number;
    end if;
    if p_action = 'approve' then
      next_status := 'Approved';
      entry := '--- APPROVED ---' || E'\n' || 'By: ' || me_name || ' on ' || at_text || coalesce(E'\n' || 'Note: ' || why, '');
      perform set_config('synxcro.bom_step', 'on', true);
      update public.boms set status = next_status, approved_by_email = me_email, approved_by_name = me_name, approved_at = now(),
        approval_log = concat_ws(E'\n\n', nullif(approval_log, ''), entry) where id = b.id;
    else
      if why is null or length(why) < 6 or length(regexp_replace(why, '[^A-Za-z]', '', 'g')) < 3 then
        raise exception 'Say why % is rejected: the buyer needs it to put it right.', b.number;
      end if;
      next_status := 'Quoting';
      entry := '--- REJECTED, back to Quoting ---' || E'\n' || 'By: ' || me_name || ' on ' || at_text || E'\n' || 'Reason: ' || why;
      perform set_config('synxcro.bom_step', 'on', true);
      update public.boms set status = next_status, rejected_by_email = me_email, rejected_by_name = me_name, rejected_at = now(),
        rejection_reason = why, approval_log = concat_ws(E'\n\n', nullif(approval_log, ''), entry) where id = b.id;
    end if;
  else
    raise exception 'Unknown step %.', p_action;
  end if;

  perform set_config('synxcro.bom_step', 'off', true);
  return next_status;
end $$;
revoke all on function public.bom_step(uuid, text, text) from public;
grant execute on function public.bom_step(uuid, text, text) to authenticated;

-- ── Nothing else may move a BOM through approval or write its stamps ──────
create or replace function public.boms_guard() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('synxcro.bom_step', true), 'off') = 'on' then return new; end if;
  if new.status is distinct from old.status
     and not (old.status in ('Draft', 'Quoting') and new.status = 'Cancelled') then
    raise exception 'A BOM moves through sign-off and approval only by its own steps.';
  end if;
  if (new.qty_signed_off_by_email, new.qty_signed_off_by_name, new.qty_signed_off_at,
      new.submitted_by_email, new.submitted_by_name, new.submitted_at,
      new.approved_by_email, new.approved_by_name, new.approved_at,
      new.rejected_by_email, new.rejected_by_name, new.rejected_at, new.rejection_reason, new.approval_log)
     is distinct from
     (old.qty_signed_off_by_email, old.qty_signed_off_by_name, old.qty_signed_off_at,
      old.submitted_by_email, old.submitted_by_name, old.submitted_at,
      old.approved_by_email, old.approved_by_name, old.approved_at,
      old.rejected_by_email, old.rejected_by_name, old.rejected_at, old.rejection_reason, old.approval_log) then
    raise exception 'Who signed off, submitted, approved or rejected a BOM is recorded by its steps only.';
  end if;
  if old.status in ('Awaiting Approval', 'Approved', 'Cancelled') then
    raise exception '% is %: it can''t be changed.', old.number, old.status;
  end if;
  return new;
end $$;
drop trigger if exists boms_guard on public.boms;
create trigger boms_guard before update on public.boms for each row execute function public.boms_guard();

-- A new BOM starts as a Draft with nothing signed, submitted or approved, whoever makes it.
create or replace function public.boms_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'Draft' then raise exception 'A new BOM starts as a Draft.'; end if;
  new.qty_signed_off_by_email := null; new.qty_signed_off_by_name := null; new.qty_signed_off_at := null;
  new.submitted_by_email := null; new.submitted_by_name := null; new.submitted_at := null;
  new.approved_by_email := null; new.approved_by_name := null; new.approved_at := null;
  new.rejected_by_email := null; new.rejected_by_name := null; new.rejected_at := null;
  new.rejection_reason := null; new.approval_log := null;
  return new;
end $$;
drop trigger if exists boms_insert_guard on public.boms;
create trigger boms_insert_guard before insert on public.boms for each row execute function public.boms_insert_guard();

-- Lines and quotes are locked once a BOM is submitted, approved or cancelled.
create or replace function public.bom_children_guard() returns trigger language plpgsql as $$
declare
  bid uuid;
  st text;
  num text;
begin
  if tg_table_name = 'bom_lines' or tg_table_name = 'supplier_quotes' then
    bid := new.bom_id;
  elsif tg_table_name = 'quote_lines' then
    select q.bom_id into bid from public.supplier_quotes q where q.id = new.quote_id;
  end if;
  select status, number into st, num from public.boms where id = bid;
  if st in ('Awaiting Approval', 'Approved', 'Cancelled') then
    raise exception '% is %: its lines and quotes are locked.', num, st;
  end if;
  return new;
end $$;
drop trigger if exists bom_lines_guard on public.bom_lines;
create trigger bom_lines_guard before insert or update on public.bom_lines for each row execute function public.bom_children_guard();
drop trigger if exists supplier_quotes_guard on public.supplier_quotes;
create trigger supplier_quotes_guard before insert or update on public.supplier_quotes for each row execute function public.bom_children_guard();
drop trigger if exists quote_lines_guard on public.quote_lines;
create trigger quote_lines_guard before insert or update on public.quote_lines for each row execute function public.bom_children_guard();
