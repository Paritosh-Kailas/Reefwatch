-- Reefwatch Supabase Schema for Community Coral Observations
-- Run this in your Supabase SQL Editor.

create extension if not exists "pgcrypto";

create table if not exists public.coral_observations (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  uploader_name text not null default 'Community Diver',
  image_url text not null,
  image_path text not null,
  lat double precision not null check (lat >= -90 and lat <= 90),
  lng double precision not null check (lng >= -180 and lng <= 180),
  species_name text,
  species_aphia_id integer,
  observation_date date,
  depth_m numeric(6, 2) check (depth_m is null or depth_m >= 0),
  health text not null check (health in ('healthy', 'bleached', 'diseased', 'dead')),
  notes text,
  status text not null default 'pending' check (status in ('pending', 'approved')),
  created_at timestamptz not null default now()
);

create index if not exists idx_coral_observations_status on public.coral_observations (status, created_at desc);
create index if not exists idx_coral_observations_species on public.coral_observations (species_name);

-- Row Level Security (RLS)
alter table public.coral_observations enable row level security;

-- Anyone can read approved observations; owners can also read their own pending ones
create policy "Public read approved observations"
  on public.coral_observations for select
  using (status = 'approved' or auth.uid()::text = user_id);

-- Authenticated users can insert only as themselves
create policy "Users insert own observations"
  on public.coral_observations for insert
  with check (auth.uid()::text = user_id);

-- Users can only update their own observations
create policy "Users update own observations"
  on public.coral_observations for update
  using (auth.uid()::text = user_id);

-- Users can only delete their own observations
create policy "Users delete own observations"
  on public.coral_observations for delete
  using (auth.uid()::text = user_id);

-- Create a public storage bucket named 'coral-photos' in Supabase Dashboard -> Storage
-- (or via SQL):
insert into storage.buckets (id, name, public)
values ('coral-photos', 'coral-photos', true)
on conflict (id) do nothing;
