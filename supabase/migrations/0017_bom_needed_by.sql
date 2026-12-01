-- SYNxCRO: when each BOM line is needed, for the cash flow by fortnight (BOM phase 4b). Run once after 0016.
-- A new BOM's lines take the stock request's "needed by" date; it can be changed per line while the BOM is open.
-- Lines already on a BOM take their request's date now, where it has one.

alter table public.bom_lines add column if not exists needed_by date;

-- Fill existing lines from their request. The lines of an approved BOM are locked by bom_children_guard, so this is
-- done with the guard's ordering flag on, for this statement only.
do $$
begin
  perform set_config('synxcro.bom_order', 'on', true);
  update public.bom_lines l
     set needed_by = r.required_by
    from public.boms b
    join public.stock_requests r on r.id = b.request_id
   where b.id = l.bom_id and l.needed_by is null and r.required_by is not null;
  perform set_config('synxcro.bom_order', 'off', true);
end $$;
