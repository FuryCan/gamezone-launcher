alter table public.games
  add column if not exists download_parts jsonb not null default '[]'::jsonb;

do $$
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
end $$;
