-- SYNxCRO: the stock list holds every column of the default import layout (the Tagex stock export).
-- Run once in Supabase after 0005. Columns without a home of their own are kept in `extra`, so nothing in a file is lost.

alter table public.stock_items add column if not exists brand text;
alter table public.stock_items add column if not exists long_description text;
alter table public.stock_items add column if not exists barcode text;
alter table public.stock_items add column if not exists product_group text;
alter table public.stock_items add column if not exists electrical_classification text;
alter table public.stock_items add column if not exists minimum_stock numeric;
alter table public.stock_items add column if not exists maximum_stock numeric;
alter table public.stock_items add column if not exists reorder_level numeric;
alter table public.stock_items add column if not exists safety_stock numeric;
alter table public.stock_items add column if not exists lead_time_days numeric;
alter table public.stock_items add column if not exists preferred_supplier text;
alter table public.stock_items add column if not exists last_purchased_from text;
alter table public.stock_items add column if not exists last_purchase_date date;
alter table public.stock_items add column if not exists last_po_number text;
alter table public.stock_items add column if not exists price_last_updated date;
alter table public.stock_items add column if not exists certifications text;
alter table public.stock_items add column if not exists sabs_approved boolean;
alter table public.stock_items add column if not exists warranty text;
alter table public.stock_items add column if not exists country_of_origin text;
alter table public.stock_items add column if not exists vat_applicable boolean;
alter table public.stock_items add column if not exists vat_rate numeric;
alter table public.stock_items add column if not exists import_item boolean;
alter table public.stock_items add column if not exists currency text;
alter table public.stock_items add column if not exists exchange_rate numeric;
alter table public.stock_items add column if not exists replaced_by text;
alter table public.stock_items add column if not exists legacy_code text;
alter table public.stock_items add column if not exists master_status text;
alter table public.stock_items add column if not exists master_match_note text;
alter table public.stock_items add column if not exists cost_updated date;
alter table public.stock_items add column if not exists extra jsonb not null default '{}'::jsonb;

-- Search also covers the legacy code and brand.
alter table public.stock_items drop column if exists search;
alter table public.stock_items add column search text generated always as (
  lower(code || ' ' || name || ' ' || coalesce(description, '') || ' ' || coalesce(manufacturer_part, '') || ' ' || coalesce(legacy_code, '') || ' ' || coalesce(brand, ''))
) stored;
