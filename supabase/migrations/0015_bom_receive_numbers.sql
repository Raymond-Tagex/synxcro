-- SYNxCRO: quantities in the BOM receiving log and messages without trailing zeros. Run once after 0014.
-- 0012/0014 wrote "+2 -> 2.000 of 4 received, 2.000 outstanding" and "That makes 5.000 received against 4 ordered":
-- the running total is rounded to three places, which kept the zeros. trim_scale() drops them ("2", "1.5").
-- Same rules as 0014; nothing else changes. Log lines already written keep their wording.

create or replace function public.bom_receive(p_line uuid, p_key text, p_qty numeric, p_issue text, p_note text) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  l public.bom_lines%rowtype;
  b public.boms%rowtype;
  me record;
  v_issue text := nullif(trim(coalesce(p_issue, '')), '');
  v_note text := left(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'), 300);
  v_tag text;
  v_total numeric;
  v_outstanding numeric;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9-]{6,40}$' then raise exception 'A delivery needs its key. Reload the page and try again.'; end if;
  v_tag := '[r:' || p_key || ']';
  select * into l from public.bom_lines where id = p_line for update;
  if not found then raise exception 'That BOM line was not found.'; end if;
  select * into b from public.boms where id = l.bom_id;
  if not public.is_member(b.company_id) or not public.bom_may_receive(b.company_id) then
    raise exception 'Only the warehouse, a buyer or an Admin records deliveries.';
  end if;
  if b.status <> 'Approved' then raise exception '% is %. Deliveries are recorded against an approved, ordered BOM.', b.number, b.status; end if;
  if l.ordered_at is null then raise exception 'Line % is not marked ordered yet.', l.line_no; end if;
  if position(v_tag in coalesce(l.receiving_log, '')) > 0 then return l.qty_received; end if;   -- the same delivery, sent twice
  if p_qty is null then raise exception 'Say how many arrived, as a number.'; end if;
  if v_issue is not null and v_issue not in ('Short', 'Damaged', 'Incorrect Item', 'Over', 'Other') then
    raise exception 'A problem is one of: Short, Damaged, Incorrect Item, Over, Other.';
  end if;
  if p_qty < 0 then
    if not public.bom_may_buy(b.company_id) then raise exception 'Only a buyer or an Admin corrects what was received.'; end if;
    if length(trim(v_note)) < 6 then raise exception 'Say why the received quantity is being corrected.'; end if;
  end if;
  if p_qty = 0 and v_issue is null then raise exception 'Nothing arrived: record a quantity, or say what the problem was.'; end if;
  v_total := trim_scale(round(l.qty_received + p_qty, 3));
  if v_total < 0 then raise exception 'That would make received %; % were received so far.', v_total, trim_scale(l.qty_received); end if;
  if p_qty > 0 and v_total > l.qty_ordered and coalesce(v_issue, '') <> 'Over' then
    raise exception 'That makes % received against % ordered. If the supplier sent more, record it as Over.', v_total, trim_scale(l.qty_ordered);
  end if;
  v_outstanding := trim_scale(greatest(0, l.qty_ordered - v_total));
  select * into me from public.bom_me(b.company_id);
  perform set_config('synxcro.bom_order', 'on', true);
  update public.bom_lines set qty_received = v_total, received_at = now(), received_by_email = me.email, received_by_name = me.name,
    receiving_log = concat_ws(E'\n', nullif(receiving_log, ''),
      to_char(now() at time zone 'Africa/Johannesburg', 'DD Mon YYYY HH24:MI') || ' ' || me.name || ': '
      || case when p_qty < 0 then 'corrected ' || trim_scale(p_qty) else '+' || trim_scale(p_qty) end
      || ' -> ' || v_total || ' of ' || trim_scale(l.qty_ordered) || ' received'
      || case when v_outstanding > 0 then ', ' || v_outstanding || ' outstanding' else '' end
      || coalesce(' | ' || v_issue, '') || case when v_note <> '' then ' | ' || v_note else '' end || ' ' || v_tag)
   where id = l.id;
  perform set_config('synxcro.bom_order', 'off', true);
  return v_total;
end $$;
revoke all on function public.bom_receive(uuid, text, numeric, text, text) from public;
grant execute on function public.bom_receive(uuid, text, numeric, text, text) to authenticated;
