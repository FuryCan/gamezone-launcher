-- Expand the single category text field to store multiple comma-separated labels.
alter table public.games
  drop constraint if exists games_category_check;

alter table public.games
  add constraint games_category_check
  check (char_length(category) between 1 and 300);
