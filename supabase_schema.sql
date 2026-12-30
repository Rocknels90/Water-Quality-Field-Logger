-- Run this SQL in Supabase SQL Editor to create the shared records table.
-- Each authenticated analyst can read shared records and insert their own records.
create table if not exists public.water_quality_readings (
  id text primary key,
  sample_id text not null unique,
  sampling_point text not null,
  ph numeric(5,2) not null check (ph >= 0 and ph <= 14),
  turbidity_ntu numeric(10,2) not null check (turbidity_ntu >= 0),
  free_residual_chlorine_mg_l numeric(10,2) not null check (free_residual_chlorine_mg_l >= 0),
  remarks text,
  evidence_image text,
  captured_at timestamptz not null,
  latitude double precision,
  longitude double precision,
  gps_accuracy_m double precision,
  analyst_email text,
  user_id uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.water_quality_readings enable row level security;

drop policy if exists "Authenticated users can view readings" on public.water_quality_readings;
create policy "Authenticated users can view readings"
on public.water_quality_readings for select to authenticated using (true);

drop policy if exists "Users can insert own readings" on public.water_quality_readings;
create policy "Users can insert own readings"
on public.water_quality_readings for insert to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users can update own readings" on public.water_quality_readings;
create policy "Users can update own readings"
on public.water_quality_readings for update to authenticated
using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Optional: restrict deletion. No delete policy is created.

-- If upgrading an existing installation, run these migration statements once.
-- First check for any duplicate or blank sample IDs before creating the unique index.
alter table public.water_quality_readings add column if not exists evidence_image text;
-- Existing rows with blank/null sample IDs must be assigned unique IDs before this index is created.
create unique index if not exists water_quality_readings_sample_id_uidx
  on public.water_quality_readings (sample_id) where sample_id is not null;
