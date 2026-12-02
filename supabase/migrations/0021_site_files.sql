-- SYNxCRO: documents and photos on a site (O&M site information, as in Tagex mod-siteinfo.js Documents / Photos tabs).
--
--   Files live in the private Storage bucket "site-files" at <company_id>/<site_id>/<uuid>-<name>. The bucket has no
--   storage policies: only the server (service role) reads or writes it, after checking the person's access level.
--   Uploads go from the browser straight to Storage through a one-time signed upload URL the server issues, so large
--   phone photos are not limited by the server's request size. Viewing uses short-lived signed URLs.
--   site_files holds what is known about each file. Files are archived with a reason, never deleted.
--   No FICA or financial documents belong here (the upload form says so).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-files', 'site-files', false, 26214400,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/msword', 'application/vnd.ms-excel',
        'text/csv', 'text/plain', 'application/zip'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.site_files (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  site_id uuid not null references public.sites (id),
  path text not null unique,                 -- the object's path in the site-files bucket
  file_name text not null,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  kind text not null check (kind in ('Document', 'Photo')),
  doc_key text check (doc_key in ('Installation Documents', 'Electrical CoC', 'System Handover', 'Warranty Documents', 'Site Photos',
    'Previous Service Reports', 'SLD', 'Electrical Drawings', 'Datasheets', 'Commissioning Documents')),
  photo_category text check (photo_category in ('Site', 'Roof', 'PV Panels', 'Inverter', 'Battery', 'DB', 'Electrical', 'Meter',
    'Equipment', 'Defect', 'Before', 'After', 'Other')),
  caption text,
  status text not null default 'Active' check (status in ('Active', 'Archived')),
  archived_reason text,
  archived_by text,
  archived_at timestamptz,
  uploaded_by text,
  uploaded_by_email text,
  created_at timestamptz not null default now(),
  constraint site_files_archive_needs_reason check (status <> 'Archived' or coalesce(length(trim(archived_reason)), 0) > 0)
);
create index if not exists site_files_site on public.site_files (site_id, status, created_at desc);

alter table public.site_files enable row level security;
drop policy if exists site_files_read on public.site_files;
create policy site_files_read on public.site_files for select using (public.can_do(company_id, 'site_information', 'view'));
drop policy if exists site_files_insert on public.site_files;
create policy site_files_insert on public.site_files for insert
  with check (public.can_do(company_id, 'site_information', 'create') or public.can_do(company_id, 'site_information', 'edit'));
drop policy if exists site_files_update on public.site_files;
create policy site_files_update on public.site_files for update
  using (public.can_do(company_id, 'site_information', 'edit')) with check (public.can_do(company_id, 'site_information', 'edit'));
drop policy if exists site_files_delete on public.site_files;
create policy site_files_delete on public.site_files for delete using (false);   -- archived, never deleted
