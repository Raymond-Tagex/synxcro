-- SYNxCRO: which BOM lines had their supplier chosen by hand. Run once after 0012.
--
-- A line to buy takes the cheapest standing price by default: whenever a quote is saved or withdrawn, every line NOT
-- chosen by hand is set to its lowest price. A line someone chose by hand keeps that choice until they change it, or
-- until "Choose the lowest price on every line" puts every line back on the cheapest.

alter table public.bom_lines add column if not exists choice_manual boolean not null default false;
