-- GameZone Launcher cloud schema
-- Apply this file in Supabase Dashboard > SQL Editor.
-- All public tables use RLS and explicit Data API grants.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.games (
  id text primary key,
  title text not null check (char_length(title) between 1 and 120),
  category text not null default 'Diğer',
  description text not null default '',
  version text not null default '1.0.0',
  cover_url text,
  download_url text,
  file_name text,
  file_size text,
  install_type text not null default 'zip' check (install_type in ('zip', 'installer', 'portable')),
  launch_path text,
  is_published boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists games_published_created_idx
  on public.games (is_published, created_at desc);
create index if not exists games_category_idx
  on public.games (category);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute procedure public.set_updated_at();

drop trigger if exists games_set_updated_at on public.games;
create trigger games_set_updated_at
before update on public.games
for each row execute procedure public.set_updated_at();

-- This function is only used by the auth.users insert trigger.
create or replace function public.handle_new_gamezone_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict (user_id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_gamezone_user() from public;

drop trigger if exists on_gamezone_auth_user_created on auth.users;
create trigger on_gamezone_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_gamezone_user();

-- The function returns only the current caller's admin status.
-- It accepts no user id and cannot be used to check another account.
create or replace function public.is_gamezone_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = (select auth.uid())
      and role = 'admin'
  );
$$;

revoke all on function public.is_gamezone_admin() from public;
grant execute on function public.is_gamezone_admin() to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.games enable row level security;

drop policy if exists "Users read own GameZone profile" on public.profiles;
create policy "Users read own GameZone profile"
on public.profiles for select
to authenticated
using ((select auth.uid()) = id);

drop policy if exists "Users update own GameZone profile" on public.profiles;
create policy "Users update own GameZone profile"
on public.profiles for update
to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

drop policy if exists "Users read own GameZone role" on public.user_roles;
create policy "Users read own GameZone role"
on public.user_roles for select
to authenticated
using ((select auth.uid()) = user_id or (select public.is_gamezone_admin()));

drop policy if exists "Public read published GameZone games" on public.games;
create policy "Public read published GameZone games"
on public.games for select
to anon, authenticated
using (is_published = true or (select public.is_gamezone_admin()));

drop policy if exists "Admins insert GameZone games" on public.games;
create policy "Admins insert GameZone games"
on public.games for insert
to authenticated
with check ((select public.is_gamezone_admin()));

drop policy if exists "Admins update GameZone games" on public.games;
create policy "Admins update GameZone games"
on public.games for update
to authenticated
using ((select public.is_gamezone_admin()))
with check ((select public.is_gamezone_admin()));

drop policy if exists "Admins delete GameZone games" on public.games;
create policy "Admins delete GameZone games"
on public.games for delete
to authenticated
using ((select public.is_gamezone_admin()));

-- New Supabase projects may not expose newly created tables to the Data API
-- automatically. Explicit grants are safe here because RLS remains enabled.
grant select on public.games to anon, authenticated;
grant insert, update, delete on public.games to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.user_roles to authenticated;
