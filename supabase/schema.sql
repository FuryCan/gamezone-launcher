-- GameZone Launcher backend schema.
-- Run this in Supabase SQL Editor after creating a project.
-- All exposed tables have RLS enabled. Admin membership is written only by the project owner.

create extension if not exists pgcrypto;

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  category text not null,
  description text not null default '',
  version text not null default '1.0.0',
  cover_url text,
  download_url text,
  file_name text,
  sha256 text,
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  file_size_label text,
  package_type text not null default 'zip' check (package_type in ('zip', 'installer', 'portable')),
  is_published boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint games_sha256_format check (sha256 is null or sha256 ~ '^[a-fA-F0-9]{64}$')
);

create table if not exists public.game_updates (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  version text not null,
  download_url text not null,
  file_name text,
  sha256 text,
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  package_type text not null default 'zip' check (package_type in ('zip', 'installer', 'portable')),
  release_notes text not null default '',
  is_mandatory boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  constraint game_updates_sha256_format check (sha256 is null or sha256 ~ '^[a-fA-F0-9]{64}$')
);

create index if not exists games_published_sort_idx
  on public.games (is_published, sort_order, title);

create index if not exists game_updates_game_published_idx
  on public.game_updates (game_id, published_at desc);

alter table public.admin_users enable row level security;
alter table public.games enable row level security;
alter table public.game_updates enable row level security;

drop policy if exists "users can read their own admin membership" on public.admin_users;
create policy "users can read their own admin membership"
  on public.admin_users for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "published games are public" on public.games;
create policy "published games are public"
  on public.games for select
  to anon, authenticated
  using (is_published = true);

drop policy if exists "admins can read all games" on public.games;
create policy "admins can read all games"
  on public.games for select
  to authenticated
  using (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "admins can insert games" on public.games;
create policy "admins can insert games"
  on public.games for insert
  to authenticated
  with check (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "admins can update games" on public.games;
create policy "admins can update games"
  on public.games for update
  to authenticated
  using (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "admins can delete games" on public.games;
create policy "admins can delete games"
  on public.games for delete
  to authenticated
  using (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "published updates are public" on public.game_updates;
create policy "published updates are public"
  on public.game_updates for select
  to anon, authenticated
  using (published_at is not null);

drop policy if exists "admins can read all updates" on public.game_updates;
create policy "admins can read all updates"
  on public.game_updates for select
  to authenticated
  using (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "admins can insert updates" on public.game_updates;
create policy "admins can insert updates"
  on public.game_updates for insert
  to authenticated
  with check (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "admins can update updates" on public.game_updates;
create policy "admins can update updates"
  on public.game_updates for update
  to authenticated
  using (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

drop policy if exists "admins can delete updates" on public.game_updates;
create policy "admins can delete updates"
  on public.game_updates for delete
  to authenticated
  using (exists (
    select 1 from public.admin_users au
    where au.user_id = (select auth.uid())
  ));

-- On projects created after the Data API exposure change, explicit grants are required.
grant select on public.games, public.game_updates to anon, authenticated;
grant insert, update, delete on public.games, public.game_updates to authenticated;
grant select on public.admin_users to authenticated;
revoke insert, update, delete on public.admin_users from anon, authenticated;

-- Promote the first administrator only after the account has registered and is confirmed.
-- Replace the email, then run this statement manually from the SQL Editor:
-- insert into public.admin_users (user_id)
-- select id from auth.users where lower(email) = lower('YOUR_EMAIL@example.com')
-- on conflict (user_id) do nothing;

