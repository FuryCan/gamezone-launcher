-- Public catalog policies must not call authenticated-only private functions.
-- The anon role can only see rows explicitly published and marked available.
drop policy if exists games_read_published_or_admin on public.games;
drop policy if exists games_read_published_anon on public.games;
create policy games_read_published_anon on public.games for select to anon
using (is_published = true and status = 'available');
drop policy if exists games_read_published_authenticated on public.games;
create policy games_read_published_authenticated on public.games for select to authenticated
using ((is_published = true and status = 'available') or (select private.is_admin()));

drop policy if exists game_updates_read_published_or_admin on public.game_updates;
drop policy if exists game_updates_read_published_anon on public.game_updates;
create policy game_updates_read_published_anon on public.game_updates for select to anon
using (exists (
  select 1 from public.games g
  where g.id = game_updates.game_id and g.is_published = true and g.status = 'available'
));
drop policy if exists game_updates_read_published_authenticated on public.game_updates;
create policy game_updates_read_published_authenticated on public.game_updates for select to authenticated
using (
  (select private.is_admin())
  or exists (
    select 1 from public.games g
    where g.id = game_updates.game_id and g.is_published = true and g.status = 'available'
  )
);
