-- SYNxCRO: BOM phase 3. Purchase orders, ordering and receiving on an approved BOM.
-- Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/bom.js orderStep / receiveStep, mod-tagexbom.js). Run after 0011.
--
--   A purchase order is one per supplier per BOM, at the approved prices: worked out (PO-2026-50001-ABC), not stored.
--   ORDERING  bom_order(bom, quote): every line bought at that supplier's quote, not yet ordered, is marked ordered for
--             its quantity to buy, with who and when. bom_unorder(line, reason) takes it back while nothing has arrived.
--             By a buyer (supplier_quotes "edit") or an Admin, on an Approved BOM only.
--   RECEIVING bom_receive(line, key, qty, issue, note): a delivery against an ordered line, added to what arrived so far.
--             More than ordered only as "Over"; 0 only with an issue; a correction (minus) only by a buyer or Admin, with a
--             reason. Each delivery is one line in the receiving log; its key makes a double submit count once.
--             By the warehouse (stock_screen "view"), a buyer or an Admin.
-- The order and receipt columns are written by these functions only.

alter table public.bom_lines add column if not exists qty_ordered numeric check (qty_ordered >= 0);
alter table public.bom_lines add column if not exists ordered_at timestamptz;
alter table public.bom_lines add column if not exists ordered_by_email text;
alter table public.bom_lines add column if not exists ordered_by_name text;
alter table public.bom_lines add column if not exists qty_received numeric not null default 0;
alter table public.bom_lines add column if not exists received_at timestamptz;
alter table public.bom_lines add column if not exists received_by_email text;
alter table public.bom_lines add column if not exists received_by_name text;
alter table public.bom_lines add column if not exists receiving_log text;

-- ── Who may buy and who may receive ───────────────────────────────────────
create or replace function public.bom_is_admin(cid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select m.can_manage_users or m.role = 'owner' from public.memberships m where m.company_id = cid and m.user_id = auth.uid() limit 1), false);
$$;
create or replace function public.bom_may_buy(cid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.bom_is_admin(cid) or public.can_do(cid, 'supplier_quotes', 'edit');
$$;
create or replace function public.bom_may_receive(cid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.bom_may_buy(cid) or public.can_do(cid, 'stock_screen', 'view');
$$;

-- What a line is to buy: what the shelf does not cover (the same sum as lib/warehouse/bom.ts).
create or replace function public.bom_line_to_order(l public.bom_lines) returns numeric language sql immutable as $$
  select greatest(0, l.qty_required - case when l.line_type = 'Service' then 0 else least(l.qty_required, coalesce(l.qty_warehouse, 0)) end);
$$;

-- The signed-in person, for stamps.
create or replace function public.bom_me(cid uuid, out email text, out name text) language plpgsql stable security definer set search_path = public as $$
begin
  select u.email into email from auth.users u where u.id = auth.uid();
  if email is null then raise exception 'Sign in again.'; end if;
  select coalesce(nullif(trim(m.full_name), ''), email) into name from public.memberships m where m.company_id = cid and m.user_id = auth.uid() limit 1;
  name := coalesce(name, email);
end $$;

-- ── Ordering ───────────────────────────────────────────────────────────────
create or replace function public.bom_order(p_bom uuid, p_quote uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  b public.boms%rowtype;
  q public.supplier_quotes%rowtype;
  me record;
  n integer;
begin
  select * into b from public.boms where id = p_bom;
  if not found or not public.is_member(b.company_id) then raise exception 'That BOM was not found.'; end if;
  if not public.bom_may_buy(b.company_id) then raise exception 'Only a buyer (supplier quotes: edit) or an Admin places orders.'; end if;
  if b.status <> 'Approved' then raise exception '% is %. A BOM is ordered once Management has approved it.', b.number, b.status; end if;
  select * into q from public.supplier_quotes where id = p_quote and bom_id = b.id;
  if not found or q.status <> 'Received' then raise exception 'That supplier quote is not standing on %.', b.number; end if;
  select * into me from public.bom_me(b.company_id);
  perform set_config('synxcro.bom_order', 'on', true);
  update public.bom_lines l
     set qty_ordered = public.bom_line_to_order(l), ordered_at = now(), ordered_by_email = me.email, ordered_by_name = me.name
   where l.bom_id = b.id and l.ordered_at is null and public.bom_line_to_order(l) > 0
     and l.chosen_quote_line_id in (select ql.id from public.quote_lines ql where ql.quote_id = q.id and ql.bom_line_id = l.id);
  get diagnostics n = row_count;
  perform set_config('synxcro.bom_order', 'off', true);
  if n = 0 then raise exception 'Every line bought from % is already marked ordered.', q.supplier_name; end if;
  return n;
end $$;

create or replace function public.bom_unorder(p_line uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.bom_lines%rowtype;
  b public.boms%rowtype;
  me record;
  why text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into l from public.bom_lines where id = p_line;
  if not found then raise exception 'That BOM line was not found.'; end if;
  select * into b from public.boms where id = l.bom_id;
  if not public.is_member(b.company_id) or not public.bom_may_buy(b.company_id) then raise exception 'Only a buyer or an Admin changes orders.'; end if;
  if b.status <> 'Approved' then raise exception '% is %.', b.number, b.status; end if;
  if l.ordered_at is null then raise exception 'Line % is not marked ordered.', l.line_no; end if;
  if l.qty_received <> 0 then raise exception 'Line % has deliveries recorded against it. Correct what was received first.', l.line_no; end if;
  if why is null or length(why) < 6 then raise exception 'Say why line % is no longer ordered.', l.line_no; end if;
  select * into me from public.bom_me(b.company_id);
  perform set_config('synxcro.bom_order', 'on', true);
  update public.bom_lines set qty_ordered = null, ordered_at = null, ordered_by_email = null, ordered_by_name = null,
    receiving_log = concat_ws(E'\n', nullif(receiving_log, ''),
      to_char(now() at time zone 'Africa/Johannesburg', 'DD Mon YYYY HH24:MI') || ' ' || me.name || ': order undone (was ' || l.qty_ordered || '). ' || why)
   where id = l.id;
  perform set_config('synxcro.bom_order', 'off', true);
end $$;

-- ── Receiving ──────────────────────────────────────────────────────────────
create or replace function public.bom_receive(p_line uuid, p_key text, p_qty numeric, p_issue text, p_note text) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  l public.bom_lines%rowtype;
  b public.boms%rowtype;
  me record;
  issue text := nullif(trim(coalesce(p_issue, '')), '');
  note text := left(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'), 300);
  tag text;
  total numeric;
  outstanding numeric;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9-]{6,40}$' then raise exception 'A delivery needs its key. Reload the page and try again.'; end if;
  tag := '[r:' || p_key || ']';
  select * into l from public.bom_lines where id = p_line for update;
  if not found then raise exception 'That BOM line was not found.'; end if;
  select * into b from public.boms where id = l.bom_id;
  if not public.is_member(b.company_id) or not public.bom_may_receive(b.company_id) then
    raise exception 'Only the warehouse, a buyer or an Admin records deliveries.';
  end if;
  if b.status <> 'Approved' then raise exception '% is %. Deliveries are recorded against an approved, ordered BOM.', b.number, b.status; end if;
  if l.ordered_at is null then raise exception 'Line % is not marked ordered yet.', l.line_no; end if;
  if position(tag in coalesce(l.receiving_log, '')) > 0 then return l.qty_received; end if;   -- the same delivery, sent twice
  if p_qty is null then raise exception 'Say how many arrived, as a number.'; end if;
  if issue is not null and issue not in ('Short', 'Damaged', 'Incorrect Item', 'Over', 'Other') then
    raise exception 'A problem is one of: Short, Damaged, Incorrect Item, Over, Other.';
  end if;
  if p_qty < 0 then
    if not public.bom_may_buy(b.company_id) then raise exception 'Only a buyer or an Admin corrects what was received.'; end if;
    if length(trim(note)) < 6 then raise exception 'Say why the received quantity is being corrected.'; end if;
  end if;
  if p_qty = 0 and issue is null then raise exception 'Nothing arrived: record a quantity, or say what the problem was.'; end if;
  total := round(l.qty_received + p_qty, 3);
  if total < 0 then raise exception 'That would make received %; % were received so far.', total, l.qty_received; end if;
  if p_qty > 0 and total > l.qty_ordered and coalesce(issue, '') <> 'Over' then
    raise exception 'That makes % received against % ordered. If the supplier sent more, record it as Over.', total, l.qty_ordered;
  end if;
  outstanding := greatest(0, l.qty_ordered - total);
  select * into me from public.bom_me(b.company_id);
  perform set_config('synxcro.bom_order', 'on', true);
  update public.bom_lines set qty_received = total, received_at = now(), received_by_email = me.email, received_by_name = me.name,
    receiving_log = concat_ws(E'\n', nullif(receiving_log, ''),
      to_char(now() at time zone 'Africa/Johannesburg', 'DD Mon YYYY HH24:MI') || ' ' || me.name || ': '
      || case when p_qty < 0 then 'corrected ' || p_qty else '+' || p_qty end
      || ' -> ' || total || ' of ' || l.qty_ordered || ' received'
      || case when outstanding > 0 then ', ' || outstanding || ' outstanding' else '' end
      || coalesce(' | ' || issue, '') || case when note <> '' then ' | ' || note else '' end || ' ' || tag)
   where id = l.id;
  perform set_config('synxcro.bom_order', 'off', true);
  return total;
end $$;

revoke all on function public.bom_order(uuid, uuid) from public;
revoke all on function public.bom_unorder(uuid, text) from public;
revoke all on function public.bom_receive(uuid, text, numeric, text, text) from public;
grant execute on function public.bom_order(uuid, uuid) to authenticated;
grant execute on function public.bom_unorder(uuid, text) to authenticated;
grant execute on function public.bom_receive(uuid, text, numeric, text, text) to authenticated;

-- ── The guard: order and receipt columns only through the functions above ──
-- Replaces the 0011 version: ordering and receiving write to the lines of an APPROVED BOM, so they pass the lock;
-- nothing else may write those columns, on any BOM.
create or replace function public.bom_children_guard() returns trigger language plpgsql as $$
declare
  bid uuid;
  st text;
  num text;
begin
  if tg_table_name = 'bom_lines' then
    if coalesce(current_setting('synxcro.bom_order', true), 'off') = 'on' then return new; end if;
    if tg_op = 'INSERT' then
      if new.qty_ordered is not null or new.ordered_at is not null or coalesce(new.qty_received, 0) <> 0 or new.receiving_log is not null then
        raise exception 'A new BOM line is not ordered or received.';
      end if;
    elsif (new.qty_ordered, new.ordered_at, new.ordered_by_email, new.ordered_by_name, new.qty_received, new.received_at,
           new.received_by_email, new.received_by_name, new.receiving_log)
          is distinct from
          (old.qty_ordered, old.ordered_at, old.ordered_by_email, old.ordered_by_name, old.qty_received, old.received_at,
           old.received_by_email, old.received_by_name, old.receiving_log) then
      raise exception 'What was ordered and received is recorded by ordering and receiving only.';
    end if;
  end if;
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
