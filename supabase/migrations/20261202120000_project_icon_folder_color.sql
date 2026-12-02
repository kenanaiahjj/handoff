-- The folder colour read from each project's logo. Empty text means the logo has no clear colour; NULL means not read yet.
alter table public.project_icon add column if not exists folder_color text;
