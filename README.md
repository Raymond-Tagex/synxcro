# SYNxRO

Field operations in sync for South African contractors. One login for Schedule, Deliver, and later Projects, Returns, Expenses and Docs.

> **SYNxRO is completely separate from the Tagex apps.** It has its own code folder (`C:\Projects\SYNxRO`), its own GitHub repo, its own Vercel project and its own Supabase database. It never reads from or writes to the Tagex apps or their Airtable bases.

## What works today

- Sign up, sign in, and create a company workspace (you become the owner).
- **Today:** the day's jobs and deliveries at a glance.
- **Schedule:** add jobs (O&M, C&I, residential, general) with site, date, time and crew, and move them from Planned to In progress to Done.
- **Deliver:** add deliveries with items, mark them dispatched, and sign off on site with received quantities, the receiver's name and a finger signature. Short deliveries are marked "Partly delivered".
- **Clients & sites:** shared by every module.
- **Team:** members and roles (owner, office, field, viewer).
- Every row belongs to one company, and Postgres row-level security stops one company from seeing another's data.

## Stack

- Next.js 15 (App Router) on Vercel
- Supabase: Postgres database and login (Supabase Auth), added through the Vercel Marketplace
- Brand: the SYNxRO Brand design system (night, volt, copper; Space Grotesk and Inter)

## First-time setup

1. **Database:** in the Vercel project, go to Storage (or Integrations) > Supabase > Create, and connect it to the `synxro` project. This creates a new Supabase project and adds `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to Vercel.
2. **Tables:** open the new Supabase project > SQL Editor, paste `supabase/migrations/0001_init.sql`, and run it.
3. **Login links:** in Supabase > Authentication > URL Configuration, set the Site URL to the SYNxRO Vercel address and add `https://<your-synxro-url>/auth/callback` to the redirect URLs.
4. **Redeploy** the Vercel project, open the site, create an account and set up your company.

## Working on it locally

```bash
cd C:\Projects\SYNxRO
npm install
copy .env.example .env.local   # then paste the Supabase URL and anon key
npm run dev
```

Open http://localhost:3000.
