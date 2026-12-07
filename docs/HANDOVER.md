# SYNxCRO handover (30 Nov 2026)

Read `CLAUDE.md` first: its rules are not negotiable (separate from the Tagex apps, never write to Airtable, nothing deleted).

## Live and working
- Next.js 15 + Supabase (via Vercel Marketplace), deployed at synxcro.vercel.app from GitHub `Raymond-Tagex/synxcro` (push to `main` deploys).
- Sign-in: SYNxCRO's own user directory (`people`, `access_levels`, `credentials`), copied once from the Tagex Identity base. Tagex scrypt password hashes and TOTP carry over. Sign-in finds a person by exact email first, then by email domain (`company_domains`).
- Admin (`/app/admin`, only people with an Admin level): people, access levels (module x operation matrix, same keys as Tagex), reset password, unlock, turn off MFA, copy from Tagex, numbering.
- Schedule (jobs with week view), Deliver (delivery notes, sign-off, printable note), Clients & sites, Team, My account.
- Every action button shows a spinner and a running timer (`components/SubmitButton.tsx`).

## Just built (migration `0005_warehouse.sql` must be run in Supabase)
Warehouse chain, matching the Tagex delivery app (`C:\Projects\dl-deploy`, read-only reference):
- **Numbering** (`next_doc_number` in SQL, `lib/numbers.ts`): SR-2026-50001, PS-2026-50001, JC-2026-50001, DN-20261130-501. Own range so paper never clashes with the Tagex apps. Admin -> Numbering sets the start numbers. Job card numbers are automatic; an Admin may type one.
- **Stock list** (`stock_items`, generic: any company): CSV upload, add by hand, or (Tagex) read-only import from the Airtable base `appeEsQofgu9tgngN` table `tblunrbqwZld0rO1J` with env `TAGEX_STOCK_AIRTABLE_TOKEN`. Live lookup at `/api/stock/search`.
- **Stock requests** (`/app/requests`): lines from the stock list, free text or a pasted list (matched by code then name); warehouse counts (0 is an answer, blank = not counted); Mark checked; Stock Check Only (reason, reopen); part picking slips (counted > 0, for the quantity found); full slip from Checked; cancel (reason, slips cancelled first); Admin RESET (full / reopen for part slips) and Admin add / take off lines while open. Printable stock-check sheet.
- **Picking slips** (`/app/picking`): Draft -> Submitted -> Partially Picked -> signed Picked / Short (every line needs a picked qty; then locked, Admin can amend), serial numbers, signature, printable slip, Create delivery note (picked quantities, unit cost snapshotted), cancel (frees the request lines).
- Delivery notes now carry `dn_number`, codes, units, serials, unit cost.

## Stock import layout (migration `0006_stock_layout.sql`)
The default layout is the Tagex stock export (`PALLADIUM_STOCK-Grid_view` CSV, 71 columns), defined once in
`lib/warehouse/stock-layout.ts` and used by the CSV upload, the Airtable import, the template download and the export
(`/api/stock/csv`, `?template=1`). "Palladium Stock Code" and "Stock Code" are both accepted. Columns without a home go to
`stock_items.extra`. Tested on the real export: 3,955 rows -> 3,931 saved, 20 with no code skipped, 4 repeated codes kept once.

## Delivery notes to Tagex depth (migration `0008_delivery_depth.sql`)
Follows the Tagex code (`mod-delivery.js`, `dn-copies.js`), not the older summary of it. Definitions in `lib/warehouse/delivery.ts`.
- Statuses: Draft, Ready for Delivery, Out for Delivery, Delivered, Partially Delivered, Rejected, Cancelled, Closed (old lower-case values carried over).
- Three signatures, one per role (`signoffs.role`): Warehouse (who issued; status unchanged), Driver (name + vehicle; -> Out for Delivery),
  Site Installer (name + company; what arrived on every line, 0 is an answer, a reason for any variance; -> Delivered / Partially Delivered).
- Close once all three have signed; an Admin may close without one, with a reason kept on the note. Cancel with a reason before site sign-off.
- Transfer reference (typed), printed in three colour copies (Warehouse green, Procurement purple, Installer orange) with REPRINT once printed before;
  the Print button counts prints (`reprint_count`, service client).
- Delivery list views: Open, Proof of delivery outstanding, Signed for awaiting close, Closed, Cancelled, All.
- Not yet: the installer signing on their own phone through a link, and an Admin replacing a signature (columns `replaced_at` / `replaced_reason` are ready).

## Stock returns (migration `0009_stock_returns.sql`)
Follows Tagex `api/_lib/stockreturn.js`. Rules in `lib/warehouse/returns.ts`, actions in `app/app/(shell)/returns/actions.ts`.
- SRN-2026-50001 from `next_doc_number()` (Admin -> Numbering). Tables `stock_returns`, `stock_return_lines`; access-level keys
  `stock_returns`, `stock_return_lines` (tick them on the levels that need Returns); deletes refused by policy.
- Raised against a note that reached site (Delivered, Partially Delivered, Closed), per line for no more than is left
  (delivered less other returns; a submitted return holds what it said, a received one what was counted). Reason and who brought it back.
- Received by someone other than the raiser: every line counted (0 allowed, never more than returned), condition and where it goes;
  only Good stock goes Back to Stock, which is the credit at the note's unit cost. Closed with the stock system's reference.
  Cancelled while Submitted by the raiser or an Admin, with a reason. Every step is written to the return log.
- Fill from Excel on Raise a return: "Download template" (`/api/returns/template?dn=`, an .xlsx pre-filled with the note's lines
  and what is left; the user fills Qty Returning and Note) and "Upload filled template" (.xlsx or .csv, read in the browser by
  `lib/sheet-read.ts`, matched by Stock Code then Description; fills the form, saves nothing). No spreadsheet library:
  `lib/xlsx-write.ts` writes the workbook with node zlib.
- The delivery note lists its returns and offers "Raise a return". Not yet: a printed return note, and job card / costing links.

## Warehouse reports (`/app/reports`, no migration)
- At a glance: the Tagex dashboard cards (picking slips outstanding / ready / short; deliveries today / outstanding /
  awaiting signature) plus open returns, each linking to its list.
- Stock sent to sites (Tagex stock allocation report, `mod-stock-manage.js`): picking slip and delivery note lines, a
  slip that became a note counted once (as the note), cancelled left out; date range, kind, search; grouped by site,
  job card, document, stock item, client or date, with sorts. Also Delivery variances and Serial numbers.
- Export to Excel (`/api/reports/xlsx`): cover, grouped sheet, all lines. Logic in `lib/warehouse/reports.ts`;
  `lib/xlsx-write.ts` now writes several sheets.
- Not done: the Tagex BOM finance reports (`mod-reports.js`, CEO summary, cash flow...) need BOMs first; clients report.

## BOM phase 1 (migration `0010_bom.sql`)
Follows Tagex `api/_lib/bom.js` (phases 2-3 there). Rules and sums in `lib/warehouse/bom.ts`, page data in
`lib/warehouse/bom-data.ts`, actions in `app/app/(shell)/bom/actions.ts`.
- Suppliers (`/app/suppliers`): name, short code (for PO numbers later), contact, VAT no.; retired, never deleted.
- BOM-2026-50001 built from ONE counted stock request (Checked / Converted To Picking Slip), one standing per request
  (unique index). Lines copy the request: qty required and the warehouse count; from stock = min(required, count),
  to buy = the rest; warehouse unit cost snapshotted from the stock list. Category from the Tagex 16 (guessed from the
  stock list category, editable); labour / travel / professional services are Service lines (all bought).
  Lines can be added by hand (services, or stock not on the request).
- Draft -> Quoting (every line needs a category) and back; Cancel with a reason. Supplier quotes while Quoting: one per
  supplier per BOM, prices per unit ex VAT with lead time; edit, withdraw (clears choices made at its prices).
  Each line's chosen quote line = the price it is bought at; "Choose the lowest price on every line".
- Totals: warehouse value, to buy ex VAT, VAT (rate per BOM, 15% default), incl VAT, per supplier.
  Printable sheet (`/print/bom/[id]`, `?qty=1` quantities only). Build BOM button on a counted stock request.
- Access-level keys: tagex_bom, tagex_bom_lines, supplier_quotes, quote_lines, suppliers (same as Tagex).
- Next phases: 3 POs per supplier, ordering, receiving; 4 costing per job card and the finance reports.

## BOM phase 2: sign-off and approval (migration `0011_bom_approval.sql`)
Follows Tagex `bom.js` signOffStep / approvalStep. Every step is the database function `public.bom_step(bom, action, reason)`
(actions: signoff, back_to_draft, submit, approve, reject), called by `bomStep` in `app/app/(shell)/bom/actions.ts`.
- Draft -> Quoting = Management's QUANTITY SIGN-OFF: access level with BOMs "approve"; every line categorised and counted.
- Quoting -> Awaiting Approval = SUBMIT (BOMs edit): refused while a line to buy has no chosen price.
- APPROVE / REJECT (BOMs approve) by someone who did NOT submit it, Admin included; reject needs a reason and goes back to Quoting.
- Who and when come from the signed-in user (auth.users email, membership name); `approval_log` is append-only.
- Triggers: `boms_guard` refuses any other status change (except Draft/Quoting -> Cancelled), stamp or log write;
  `boms_insert_guard` makes a new BOM a Draft with no stamps; `bom_children_guard` locks lines and quotes once
  Awaiting Approval, Approved or Cancelled.
- Printed sheet fills Prepared by / Quantities signed off by / Approved by from the stamps.

## Supplier quote upload, cheapest by default, price comparison (migration `0013_bom_choice.sql`)
- Each quote form (add and edit) has "Download quote template" (`/api/bom/quote-template?bom=&quote=`: the lines to buy,
  with that quote's prices so far) and "Upload the supplier's quote" (`components/QuoteUpload.tsx`: .xlsx or .csv, the
  template or the supplier's own sheet; heading row found in the first 15 rows; rows matched by Line, then Stock Code,
  then Description; prices read by `parseMoney` ("R 1 234,50", "1,234.50"...)). It fills the form; Save quote saves.
- Cheapest by default: after a quote is saved or withdrawn, every line to buy NOT chosen by hand takes its lowest standing
  price (`autoChoose` in bom/actions.ts). A choice made by hand sets `bom_lines.choice_manual` and stays; "Choose the
  lowest price on every line" resets every line to cheapest.
- Price comparison on the BOM page: one row per item to buy, one column per supplier with a standing quote: unit price,
  line total, lead time, Lowest / Chosen; a radio per cell chooses the supplier; per-supplier totals underneath.

## BOM phase 3: purchase orders, ordering, receiving (migration `0012_bom_ordering.sql`)
Follows Tagex `bom.js` orderStep / receiveStep and the ordering view in `mod-tagexbom.js`.
- Purchase orders are worked out, not stored: one per supplier per BOM (lines grouped by the quote their chosen price is on),
  numbered PO-2026-50001-ABC (BOM number + supplier short code). Printed at `/print/po/[bom]?quote=`, Excel at `/api/bom/po`.
- Ordering, on an Approved BOM: `bom_order(bom, quote)` marks every unordered line of that supplier ordered for its qty to buy
  (who/when); `bom_unorder(line, reason)` while nothing has arrived. Buyer = supplier_quotes "edit", or an Admin.
- Receiving: `bom_receive(line, key, qty, issue, note)` adds a delivery; over the order only as "Over"; 0 only with an issue;
  minus (a correction) only by a buyer/Admin with a reason; each delivery one line in `receiving_log`, its key making a double
  submit count once. Warehouse = stock_screen "view" (as in Tagex), a buyer or an Admin.
- `bom_children_guard` (replaced) refuses any write of the order/receipt columns outside these functions, and still locks the
  rest of an Approved BOM's lines.
- Not done from Tagex: lines taken off as not required, stock supplied directly to site (Qty Delivered / Delivery Ref),
  joining duplicates. Next: phase 4, costing per job card and the finance reports.

## BOM phase 4a: project costing (migration `0016_costing.sql`)
Follows Tagex `api/_lib/projectcosting.js`. Sums in `lib/finance/costing-math.ts` (tested on their own), reads in
`lib/finance/costing.ts`, pages `app/app/(shell)/costing/`, Excel `/api/costing/xlsx`. Finance -> Costing.
- Money kept off the job card: `job_costing` (budget, client's quote / project value, ex VAT) and `job_cost_entries`
  (Labour, Transport, Accommodation, Rental, Other; dated; voided with a reason, never deleted).
- Who: access-level key `project_costing` (view / edit); on plain roles owners and office only (`public.costing_can`,
  and the same in `buildCan`).
- Actual = materials (the job's BOMs, cancelled left out: stock at its cost + bought at the chosen price, less returns
  credited once Received/Closed) + other costs. Status: loss (> quote), over (> budget), watch (> 90% budget), unset, ok.
  A BOM belongs to a job through its stock request's job card.

## BOM phase 4b: finance reports (migration `0017_bom_needed_by.sql`)
Follows Tagex `api/_lib/bomreport.js`. Sums in `lib/finance/bom-report-math.ts` (tested on their own), reads in
`lib/finance/bom-report.ts`, display `components/BomReportView.tsx` (screen and print the same), page
`/app/costing/reports` (Finance -> BOM reports), print `/print/bom-report`, Excel `/api/bom-report/xlsx`.
- One BOM or every BOM not cancelled; CEO summary (with the job cards' quote/budget/actual from costing), cash flow by
  fortnight, supplier commitments (PO numbers, committed/ordered/received/outstanding/not ordered), category breakdown,
  or all four. For people with project_costing (and BOMs view), as in Tagex.
- Cash flow needs `bom_lines.needed_by` (0017): copied from the stock request's needed-by when a BOM is built, editable
  per line while the BOM is open. Calendar fortnights from Monday 1 Jan 2024, the same on every BOM.
- Not from Tagex: the DELV bucket (stock already issued against a BOM) and FN1-numbered fortnights per BOM.

## O&M phase 1: scheduler and job cards (migration `0018_site_visits.sql`)
Follows `C:\Projects\om-jc-logistics` (reference only). A job card (`jobs`) is the job; its time on site is one or more
`site_visits`, each with `visit_technicians` (company people, from `company_people(cid)`).
- Visit types, priorities (Low/Normal/High/Urgent) and statuses Draft -> Scheduled -> Confirmed -> In Progress ->
  Completed, plus Cancelled (reason) and Rescheduled (the old visit stays, a new one is booked). Helpers in `lib/om/visits.ts`;
  times are SAST (+02:00).
- Double-booking: a technician already on an active visit that overlaps is reported, and booking needs a written reason
  (`conflict_reason`), as in Tagex. Actions in `app/app/(shell)/schedule/visit-actions.ts`, form `components/VisitForm.tsx`.
- Schedule: month / week / day calendar with a technician filter. Job cards list `/app/schedule/jobs`, job card page
  `/app/schedule/jobs/[id]`, printable form `/print/jobcard/[id]` (visits, technicians, work done, signatures).
- Record scope: an access level's `site_visits` scope "Assigned Only" (and plain field role) sees only visits they are on
  (`visit_visible` in RLS).
- 0018 moves every job with a `scheduled_date` to one visit (start time or 08:00, two hours). `jobs.scheduled_date`,
  `start_time` and `crew` are no longer edited; costing still reads `scheduled_date` for sorting.

## O&M phase 2: service tickets (migration `0019_tickets.sql`)
Follows `om-jc-logistics` (mod-scheduler.js TK, guards.js). A ticket is one reported fault: one job card has many
tickets, one ticket has many visits (`site_visits.ticket_id`). Numbered TKT-2026-0001 by `next_doc_number('TKT')`.
- Statuses, categories and channels as in Tagex (`lib/om/tickets.ts`). Monitoring needs who and an end date that has not
  passed; Resolved / Monitoring / Closed need the resolution; Cancelled needs a reason (checked in the action and by
  table constraints). Monitoring past its end date is flagged red. Never deleted.
- Booking a visit from a ticket (`/app/schedule/visit/new?ticket=`) moves it to Visit Scheduled (Second Visit Required
  -> Second Visit Scheduled) and attaches the visit's job card if the ticket had none (`lib/om/ticket-log.ts`).
- History in `ticket_events` (logged, status, notes, visits, details), written and never edited.
- Money: `ticket_costs` (cost recoverable, cost) behind `ticket_cost_can`: hidden when the access level denies
  "Cost Recoverable" on tickets, and from the plain field role. The history says only that the cost changed.
- Pages: `/app/tickets` (Operations -> Tickets), `/app/tickets/new`, `/app/tickets/[id]`, print `/print/ticket/[id]`;
  tickets listed on the job card page; open tickets on the Dashboard.
- Not yet: spares on a ticket (Tagex requests parts from the stock list on a ticket or visit).

## O&M phase 3: site information (migration `0020_site_information.sql`)
Follows `om-jc-logistics` (mod-siteinfo.js). The permanent profile of a site and its system, on `/app/sites/[id]`
(open a site from Clients & sites). Governed by the Tagex `site_information` module.
- `site_profiles` (one row per site): status, category, type, SUB/SOL, people, site contact, dates, contract type and
  term (no money), the system (panels, inverters, batteries, monitoring), notes, and the document checklist
  (Complete / Missing / Pending / Not Applicable per document). The fields are listed once in `lib/om/site-info.ts`
  (PROFILE_GROUPS), used by both the page and `saveSiteProfile`.
- `site_equipment`: type, make, model, serial (a serial already on file needs "record it anyway"), quantity, dates,
  warranty expiry (expired / ending within 90 days flagged), status. Retired with Removed / Replaced, never deleted.
- `site_events`: the site's history, never edited. No FICA or financial fields, by design.
- A ticket can name the equipment at fault (`tickets.equipment_id`); the ticket shows its warranty. Job cards and
  tickets link to the site page; the site page lists its job cards and tickets.
- Not yet: CSV import of sites, the site report PDF.

## Site documents and photos (migration `0021_site_files.sql`)
- Private Storage bucket `site-files` (25 MB a file; photos, PDF, Office, CSV, text, zip), objects at
  `<company_id>/<site_id>/<uuid>-<name>`. No storage policies: only the server (service role) touches it.
- Upload (`components/SiteFileUpload.tsx`, `app/app/(shell)/sites/file-actions.ts`): the server checks the person and
  issues one-time signed upload URLs; the browser PUTs the files straight to Storage (two at a time, with progress), so
  Vercel's ~4.5 MB request limit does not apply; then the server confirms each object exists in that company's and
  site's folder and records it in `site_files`. A document filed under a checklist heading marks it Complete.
- Viewing: signed links valid for an hour, made when the site page loads. Photos show as a gallery by category.
- Archived with a reason, never deleted (the file stays in storage). No FICA or financial papers (the form says so).

## O&M phase 4: dashboard and reports (no migration)
- `/app/om` (nav: Operations -> O&M overview): open tickets (urgent, unassigned, monitoring ended, age buckets, by status,
  category and person, opened/resolved this month, average days to resolve), site visits (today, this week, completed this
  month, next 14 days with no technician, past and still open, per technician this week), and sites (systems by status,
  offline, services overdue or due in 30 days, warranties expired or ending in 90 days, faulty equipment, missing documents).
  Each section shows only when the person can view tickets, jobs or site information. The sums are pure functions in
  `lib/om/om-math.ts`.
- Ticket list report (Tagex ticket-report.js): `/print/tickets` and `/api/tickets/xlsx`, both from `lib/om/ticket-list.ts`,
  carrying the Tickets page filters (show, category, mine, q) and a sort (ticket number, date reported, technician). Buttons on
  the Tickets page and the overview. Never includes cost.
- Service ticket report (Tagex ticketreport.js): `/print/ticket/[id]?report=1` adds every visit with its status (cancelled
  too), the activity log (cost entries left out) and the resolution, monitoring and closing dates. "Full report" on the ticket.

## Spares on tickets and visits (migration `0022_ticket_spares.sql`)
- `ticket_spares`: one line per part asked for on a ticket (stock list item or typed), optionally on a visit. Governed by
  the tickets permission, as in Tagex. Taken off with a reason, never deleted. `ticket_events` gains the kind "Spares".
- Asking for spares (ticket page, "Ask for spares") moves a ticket that is being worked or monitored to Awaiting Spares.
  Spares asked for before any visit go with the next visit booked (`ticketVisitBooked` adopts them, and the ticket then
  waits in Awaiting Spares), as Tagex does.
- "Send N to the warehouse" raises one ordinary stock request (SR, `stock_requests.ticket_id` set) on the ticket's job card
  and site, needed by the first visit's date, Urgent for High/Urgent tickets. Needs `requests:create`. Each spare points at
  its request line (server-owned write). Where a part is (With warehouse, Being picked, Issued N on PS-..., Not supplied,
  Request cancelled) is read live from the SR and picking slip with the service client, so technicians see it without the
  warehouse pages. This closes the Tagex gap where nobody could fill "Qty Issued".
- The technician records what was fitted (0 is an answer). The visit page lists its "Spares to take"; the ticket form and
  the service ticket report print a Spares table; the SR page names its ticket.
- Technicians who cannot open the stock list can still search it for spares: `/api/stock/search?for=tickets` (tickets
  create/edit, service client, company filter). `cleanLines` moved to `lib/warehouse/lines.ts` and is shared.

## Billing with Paystack (migration `0023_billing.sql`)
- Prices are code: `lib/billing/plans.ts` (commercial plan: Starter R2,500, Pro R6,500, Enterprise R15,000 a month excl.
  VAT; annual = 12 months for 10; VAT 15% added; extra users R150, invoiced by hand). Pure functions, tested.
- `company_billing` (one row per company: plan, interval, trial_ends, paid_until, complimentary, discount) and
  `billing_payments` (every attempt, with period bought). Members read billing (for the banner); payments only
  `billing_admin` (owner or a user manager). Only the service role writes either.
- New companies get a 14-day trial (trigger). Existing companies got a 14-day trial and a plan by head count. Tagex:
  free until 29 Dec 2026, then 50% off until 29 Dec 2027 (founding customer).
- Paid up to max(trial_ends, paid_until). Banner from 7 days before; 7 days' grace; then READ-ONLY: `billing_locked()`
  makes `can_do` and `can_edit` refuse every write in the database, and `getContext().can` refuses create/edit/delete in
  the app. Viewing, printing and export keep working. Payment and billing pages still work.
- `companies.plan` and `companies.modules` can no longer be changed by signed-in users (trigger); only the server.
- Pay: `/app/billing` (owner / Admin). The server prices it, records a pending payment, sends the payer to Paystack.
  It counts only after `verifyAndApply` re-reads the transaction from Paystack (amount and currency must match), from
  the webhook `/api/billing/paystack` (HMAC SHA-512 signature) or the return page. A payment adds time from the end of
  the current paid period, once (claimed atomically from pending).
- To switch on: put the Paystack secret key in Vercel as `PAYSTACK_SECRET_KEY` (test key first), and set the webhook URL
  in Paystack to `https://synxcro.vercel.app/api/billing/paystack`. Without the key the page shows prices and says to pay
  by EFT.
- By hand (SQL editor), e.g. after an EFT: `update company_billing set paid_until = '2027-01-31' where company_id = '…';`
  Complimentary: `set complimentary = true`. Discount: `set discount_pct = 50, discount_until = '…', discount_note = '…'`.
- Known gaps: no automatic recurring charge (each period is paid by hand from the Billing page); no PDF invoice yet;
  money pages on plain roles (`costing_can` without Access Levels) are not locked.

## Not built yet (next, in this order)
1. Billing follow-ups: invoice PDF, automatic monthly charge (Paystack authorization or subscriptions), reminder emails.

## Verified on the live site (30 Nov 2026)
The SR -> PS -> DN chain was clicked through end to end on synxcro.vercel.app (SR-2026-50001, PS-2026-50001, DN-20261130-501 are
test records). Delivery note depth (0008) type-checks and builds; it has not been clicked through yet.
