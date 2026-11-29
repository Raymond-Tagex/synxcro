# SYNxRO: notes for Claude

## Hard rule: stay separate from the Tagex apps
- This repo is the **only** place SYNxRO code lives: `C:\Projects\SYNxRO` and GitHub `Raymond-Tagex/synxro`.
- **Never** edit, import from, deploy or change env vars on any other folder in `C:\Projects`, any other GitHub repo, or any other Vercel project. Those are the live Tagex apps, and they must not change.
- SYNxRO data lives only in its own Supabase project. Do not connect to the Tagex Airtable bases. If Tagex data is needed later, write a one-way, read-only import script that copies it in, and never write back.

## Architecture
- Next.js 15 App Router, server components and server actions. No client state library.
- Supabase via `@supabase/ssr`: `lib/supabase/server.ts` (server), `lib/supabase/middleware.ts` (session refresh and `/app` guard).
- Multi-tenant: every table has `company_id`. Row-level security uses `is_member`, `can_edit` and `is_owner` (see `supabase/migrations`). Always set `company_id` on insert from `getContext()` and filter by it on update.
- `lib/company.ts#getContext()` returns the user, their company, role and modules. Pages under `app/app/(shell)` use it.
- Modules: `MODULES` in `lib/company.ts`. A module is visible when `ready` is true and the company's `modules` array includes it.

## Database changes
- Add a new numbered file in `supabase/migrations/` (e.g. `0002_projects.sql`). Never edit a migration that has already run.
- Every new table needs `company_id`, RLS enabled, and the four policies (read, insert, update, delete).

## Brand
- Colours and type tokens are in `app/globals.css` and match the "SYNxRO Brand" design system: night `#0E1626`, volt `#C5F03D` (with ink text only, never as text on light), copper `#F2713B`, circuit `#3348E0`.
- Write the name as SYNxRO, with a lower-case x. Status always shows a word, never colour alone. Tap targets are at least 44px.

## Roadmap (one-month target: Tagex paying by 29 December 2026)
1. Done: login, companies, Schedule, Deliver, clients and sites.
2. Next: team invites by email, a week calendar view for Schedule, delivery note PDF, mobile polish.
3. Then: billing (Paystack), Projects, Returns, Expenses, Docs.
