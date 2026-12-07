# SYNxCRO

Field operations in sync for South African contractors. One login for Schedule, Deliver, and later Projects, Returns, Expenses and Docs.

> **SYNxCRO is completely separate from the Tagex apps.** It has its own code folder (`C:\Projects\SYNxCRO`), its own GitHub repo, its own Vercel project and its own Supabase database. It never reads from or writes to the Tagex apps or their Airtable bases.

## What works today

- Sign up, sign in, and create a company workspace (you become the owner).
- **Today:** the day's jobs and deliveries at a glance.
- **Schedule:** add jobs (O&M, C&I, residential, general) with site, date, time and crew, and move them from Planned to In progress to Done.
- **Deliver:** add deliveries with items, mark them dispatched, and sign off on site with received quantities, the receiver's name and a finger signature. Short deliveries are marked "Partly delivered".
- **Clients & sites:** shared by every module.
- **Team:** invite people by email, change roles and remove members (owner, office, field, viewer). Invited people join automatically when they sign up with that email.
- Every row belongs to one company, and Postgres row-level security stops one company from seeing another's data.

## Stack

- Next.js 15 (App Router) on Vercel
- Supabase: Postgres database and login (Supabase Auth), added through the Vercel Marketplace
- Brand: the SYNxCRO Brand design system (night, volt, copper; Space Grotesk and Inter)

## First-time setup

1. **Database:** in the Vercel project, go to Storage (or Integrations) > Supabase > Create, and connect it to the `synxro` project. This creates a new Supabase project and adds `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to Vercel.
2. **Tables:** open the new Supabase project > SQL Editor, and run each file in `supabase/migrations/` in order (0001, then 0002).
3. **Login links:** in Supabase > Authentication > URL Configuration, set the Site URL to the SYNxCRO Vercel address and add `https://<your-synxro-url>/auth/callback` to the redirect URLs.
4. **Redeploy** the Vercel project, open the site, create an account and set up your company.

## Tagex staff: sign in with their Tagex accounts

Tagex Energy signs in with the **same email, password and authenticator code as the Tagex apps**. SYNxCRO checks them against the Tagex Identity & Access Airtable base **read-only**, and copies each person's Access Levels (module, operation and field rules, merged exactly as the Tagex apps merge them). Nothing is ever written back to Airtable.

- A person disabled, locked or re-roled in Tagex Admin is updated in SYNxCRO within 10 minutes.
- SYNxCRO keeps its own lockout (5 failed attempts, 15 minutes) and its own sign-in log (`auth_events`), because it can't write Tagex's.
- Tagex staff can't create SYNxCRO passwords, so their accounts can't be reached any other way.

Setup, once:

1. In Airtable, create a personal access token with scope **data.records:read** and access to the **TAGEX – Identity & Access** base only.
2. In Vercel > synxcro > Settings > Environment Variables, add `TAGEX_IAM_AIRTABLE_TOKEN` with that token (Production and Preview), then redeploy.
3. In Supabase > SQL Editor, run `supabase/migrations/0003_tagex_identity.sql`, then:
   `select public.connect_tagex_identity('Tagex Energy');`

Access Level modules used by SYNxCRO: `clients` (clients and sites), `site_visits` (Schedule), `delivery_notes` and `delivery_lines` (Deliver), `signatures` (on-site sign-off).

## User directory: Admin manages everyone in SYNxCRO

1. In Supabase > SQL Editor, run `supabase/migrations/0004_directory.sql`.
2. Sign in as an Admin and open **Admin** > **Copy users from Tagex now**. This copies every user and Access Level, with their current passwords and authenticator codes. Airtable is only read.
3. From then on, people sign in against SYNxCRO, and Admins add people, change access levels, reset passwords, unlock accounts and turn off authenticator codes on the Admin screen. Changes in the Tagex apps no longer reach SYNxCRO.
4. Optional: once the copy is done, remove `TAGEX_IAM_AIRTABLE_TOKEN` from Vercel.

## Warehouse: stock list, stock requests, picking slips, numbering

1. In Supabase > SQL Editor, run `supabase/migrations/0005_warehouse.sql`, then `0006_stock_layout.sql`, then `0007_delivery_site_name.sql`, then `0008_delivery_depth.sql`, then `0009_stock_returns.sql`, then `0010_bom.sql`, then `0011_bom_approval.sql`, then `0012_bom_ordering.sql`, then `0013_bom_choice.sql`, `0014_bom_receive_fix.sql`, `0015_bom_receive_numbers.sql`, `0016_costing.sql`, `0017_bom_needed_by.sql`, `0018_site_visits.sql`, `0019_tickets.sql`, `0020_site_information.sql`, `0021_site_files.sql`, `0022_ticket_spares.sql`, `0023_billing.sql`.
2. Admin > Numbering: check the start numbers (default SR/PS/JC 50001, DN 501 a day).
3. Stock list: upload a CSV in the default layout (Download template on the Stock list page; the Tagex stock export works as is), add items by hand, or, for Tagex, set `TAGEX_STOCK_AIRTABLE_TOKEN` in Vercel
   (a read-only Airtable token with `data.records:read` on the stock base) and press "Import from Airtable stock base".
4. Give access levels the areas they need: Stock list, Stock requests, Stock request lines, Picking slips, Picking slip lines.

## Working on it locally

```bash
cd C:\Projects\SYNxCRO
npm install
copy .env.example .env.local   # then paste the Supabase URL and anon key
npm run dev
```

Open http://localhost:3000.
