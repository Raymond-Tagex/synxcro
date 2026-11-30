-- SYNxCRO: a delivery note keeps the site name as typed on the stock request, like the picking slip does.
-- Without it, a request for a site that is not on the site list reached the delivery note as "No site".
-- Run once in Supabase after 0006. The deliveries table keeps its existing RLS policies.

alter table public.deliveries add column if not exists site_name text;

-- Notes already made from a picking slip take the slip's site name.
update public.deliveries d
set site_name = ps.site_name
from public.picking_slips ps
where d.picking_slip_id = ps.id
  and d.site_name is null
  and ps.site_name is not null;
