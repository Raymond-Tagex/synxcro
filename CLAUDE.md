# SYNxCRO: notes for Claude

## Hard rule: stay separate from the Tagex apps
- This repo is the **only** place SYNxCRO code lives: `C:\Projects\SYNxCRO` and GitHub `Raymond-Tagex/synxro`.
- **Never** edit, import from, deploy or change env vars on any other folder in `C:\Projects`, any other GitHub repo, or any other Vercel project. Those are the live Tagex apps, and they must not change.
- SYNxCRO data lives only in its own Supabase project. Do not connect to the Tagex Airtable bases. If Tagex data is needed later, write a one-way, read-only import script that copies it in, and never write back.

## Architecture
- Next.js 15 App Router, server components and server actions. No client state library.
- Supabase via `@supabase/ssr`: `lib/supabase/server.ts` (server), `lib/supabase/middleware.ts` (session refresh and `/app` guard).
- Multi-tenant: every table has `company_id`. Row-level security uses `is_member`, `can_edit` and `is_owner` (see `supabase/migrations`). Always set `company_id` on insert from `getContext()` and filter by it on update.
- `lib/company.ts#getContext()` returns the user, their company, role and modules. Pages under `app/app/(shell)` use it.
- Modules: `MODULES` in `lib/company.ts`. A module is visible when `ready` is true and the company's `modules` array includes it.

## Tagex Identity (read-only)
- Companies with `identity_provider = 'tagex_iam'` sign in through `lib/tagex/iam.ts`, which only READS the Tagex Identity & Access base (users `tblCIDKFtir7xQsr9`, access levels `tblkIysBGLDHaiXhI`). Never add an Airtable write.
- `lib/tagex/permissions.ts` is a port of the Tagex permission engine (combineRoles, mergeRolePermissions, effectivePermissions). Keep it in step with the reference copy in the Tagex apps.
- The merged permissions are stored on `memberships.permissions`. RLS enforces module + operation through `can_do(company, module, op)`; pages hide denied fields through `ctx.hidden(area, column)`.
- Area-to-module map: `MODULE_KEYS` in `lib/company.ts`. Column-to-Tagex-field map: `FIELD_NAMES` in the same file.

## SYNxCRO user directory (own copy)
- Companies with `identity_provider = 'directory'` keep their own users: tables `people`, `access_levels`, `person_levels`, `credentials` (migration 0004). `credentials` has RLS on and no policies: only the service-role client touches it.
- `lib/tagex/import.ts` copies users and Access Levels from Tagex once (read-only on Airtable). After that, SYNxCRO is the source of truth; Admin manages everything at `/app/admin`.
- Passwords use the Tagex scrypt format (`lib/passwords.ts`), so imported hashes keep working. Sign-in: `signInWithDirectory` in `app/login/actions.ts`.
- `lib/directory.ts` `syncPerson` writes the effective permissions into `memberships` (source 'directory'); call it after any change to a person or level. Never let the last active Admin be removed (`activeAdminCount`).

## Warehouse chain (migration 0005)
- SR -> PS -> DN, matching the Tagex delivery app (`C:\Projects\dl-deploy` is the reference; read it, never change it). See `docs/HANDOVER.md`.
- Numbers come only from `next_doc_number()` (atomic, never reused). Never build a number in app code.
- Nothing is deleted: cancel with a reason, take lines off with `removed = true`, retire stock items with a status.
- Counts and picked quantities: 0 is an answer, blank (null) means nobody looked. Signing needs every line filled.
- Server-owned writes (a request line's `picking_slip_id`, a request's status after a slip) use the service client.
- The stock list is generic (`stock_items`): CSV upload, by hand, or read-only Airtable import. Never call it "Palladium" in the UI.

## Database changes
- Add a new numbered file in `supabase/migrations/` (e.g. `0002_projects.sql`). Never edit a migration that has already run.
- Every new table needs `company_id`, RLS enabled, and the four policies (read, insert, update, delete).

## Brand
- Colours and type tokens are in `app/globals.css` and match the "SYNxCRO Brand" design system: night `#0E1626`, volt `#C5F03D` (with ink text only, never as text on light), copper `#F2713B`, circuit `#3348E0`.
- Write the name as SYNxCRO, with a lower-case x. Status always shows a word, never colour alone. Tap targets are at least 44px.

## Roadmap (one-month target: Tagex paying by 29 December 2026)
1. Done: login, companies, Schedule, Deliver, clients and sites.
2. Done: team invites (Team page; joins on sign-in via accept_invites). Next: a week calendar view for Schedule, delivery note PDF, mobile polish.
3. Then: billing (Paystack), Projects, Returns, Expenses, Docs.
