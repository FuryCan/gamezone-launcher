-- GameZone cloud schema. Safe to re-run.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'GameZone Üyesi' check (char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin'))
);
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (char_length(slug) between 1 and 140),
  title text not null check (char_length(title) between 1 and 120),
  category text not null check (char_length(category) between 1 and 300),
  description text not null default '',
  version text not null default '1.0.0',
  cover_url text not null default '',
  download_url text not null default '',
  download_parts jsonb not null default '[]'::jsonb,
  file_name text not null default '',
  sha256 text not null default '' check (sha256 = '' or sha256 ~ '^[a-f0-9]{64}$'),
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  package_type text not null default 'zip' check (package_type in ('zip','installer','portable')),
  status text not null default 'draft' check (status in ('draft','available')),
  is_published boolean not null default false,
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.games add column if not exists download_parts jsonb not null default '[]'::jsonb;

do $
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'games_download_parts_check'
      and conrelid = 'public.games'::regclass
  ) then
    alter table public.games
      add constraint games_download_parts_check
      check (
        jsonb_typeof(download_parts) = 'array'
        and (
          jsonb_array_length(download_parts) = 0
          or jsonb_array_length(download_parts) between 2 and 20
        )
      );
  end if;
end $;

create table if not exists public.game_updates (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  version text not null,
  download_url text not null,
  file_name text not null default '',
  sha256 text not null default '' check (sha256 = '' or sha256 ~ '^[a-f0-9]{64}$'),
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  package_type text not null default 'zip' check (package_type in ('zip','installer','portable')),
  release_notes text not null default '',
  is_mandatory boolean not null default false,
  published_at timestamptz not null default now()
);
create table if not exists public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id uuid not null references public.games(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, game_id)
);
create index if not exists games_catalog_order_idx on public.games (sort_order, title) where is_published = true;
create index if not exists game_updates_game_published_idx on public.game_updates (game_id, published_at desc);
create index if not exists favorites_game_id_idx on public.favorites (game_id);

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid()) and ur.role = 'admin');
$$;
revoke all on function private.is_admin() from public;
grant execute on function private.is_admin() to authenticated;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(left(new.raw_user_meta_data ->> 'display_name', 40), ''), 'GameZone Üyesi'))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public;
drop trigger if exists on_auth_user_created_gamezone on auth.users;
create trigger on_auth_user_created_gamezone after insert on auth.users
for each row execute function private.handle_new_user();

create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end; $$;
revoke all on function private.touch_updated_at() from public;
drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles
for each row execute function private.touch_updated_at();
drop trigger if exists games_touch_updated_at on public.games;
create trigger games_touch_updated_at before update on public.games
for each row execute function private.touch_updated_at();

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.games enable row level security;
alter table public.game_updates enable row level security;
alter table public.favorites enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated
using ((select auth.uid()) = id);
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists user_roles_select_self_or_admin on public.user_roles;
create policy user_roles_select_self_or_admin on public.user_roles for select to authenticated
using ((select auth.uid()) = user_id or (select private.is_admin()));

drop policy if exists games_read_published_or_admin on public.games;
drop policy if exists games_read_published_anon on public.games;
create policy games_read_published_anon on public.games for select to anon
using (is_published = true and status = 'available');
drop policy if exists games_read_published_authenticated on public.games;
create policy games_read_published_authenticated on public.games for select to authenticated
using ((is_published = true and status = 'available') or (select private.is_admin()));
drop policy if exists games_admin_insert on public.games;
create policy games_admin_insert on public.games for insert to authenticated
with check ((select private.is_admin()));
drop policy if exists games_admin_update on public.games;
create policy games_admin_update on public.games for update to authenticated
using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists games_admin_delete on public.games;
create policy games_admin_delete on public.games for delete to authenticated
using ((select private.is_admin()));

drop policy if exists game_updates_read_published_or_admin on public.game_updates;
drop policy if exists game_updates_read_published_anon on public.game_updates;
create policy game_updates_read_published_anon on public.game_updates for select to anon
using (exists (
  select 1 from public.games g
  where g.id = game_updates.game_id and g.is_published = true and g.status = 'available'
));
drop policy if exists game_updates_read_published_authenticated on public.game_updates;
create policy game_updates_read_published_authenticated on public.game_updates for select to authenticated
using ((select private.is_admin()) or exists (
  select 1 from public.games g
  where g.id = game_updates.game_id and g.is_published = true and g.status = 'available'
));
drop policy if exists game_updates_admin_insert on public.game_updates;
create policy game_updates_admin_insert on public.game_updates for insert to authenticated
with check ((select private.is_admin()));
drop policy if exists game_updates_admin_update on public.game_updates;
create policy game_updates_admin_update on public.game_updates for update to authenticated
using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists game_updates_admin_delete on public.game_updates;
create policy game_updates_admin_delete on public.game_updates for delete to authenticated
using ((select private.is_admin()));

drop policy if exists favorites_select_own on public.favorites;
create policy favorites_select_own on public.favorites for select to authenticated
using ((select auth.uid()) = user_id);
drop policy if exists favorites_insert_own on public.favorites;
create policy favorites_insert_own on public.favorites for insert to authenticated
with check ((select auth.uid()) = user_id);
drop policy if exists favorites_delete_own on public.favorites;
create policy favorites_delete_own on public.favorites for delete to authenticated
using ((select auth.uid()) = user_id);

grant usage on schema public to anon, authenticated;
grant select on public.games, public.game_updates to anon, authenticated;
grant select on public.profiles, public.user_roles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant insert, update, delete on public.games, public.game_updates to authenticated;
grant select, insert, delete on public.favorites to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='games') then
      alter publication supabase_realtime add table public.games;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='game_updates') then
      alter publication supabase_realtime add table public.game_updates;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='favorites') then
      alter publication supabase_realtime add table public.favorites;
    end if;
  end if;
end $$;
