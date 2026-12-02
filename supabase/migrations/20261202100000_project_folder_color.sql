-- A colour the team picks for each project's folder. Empty means the default, picked from the project id.
alter table public.project add column if not exists folder_color text;
