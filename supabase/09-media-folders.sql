begin;

create table public.media_folders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100)
);

create unique index media_folders_name_idx on public.media_folders (lower(name));

alter table public.media_folders enable row level security;
revoke all on public.media_folders from anon, authenticated;
grant select, insert on public.media_folders to service_role;

alter table public.media_albums add column folder_id uuid references public.media_folders(id);
create index media_albums_folder_idx on public.media_albums (folder_id);
create index media_assets_album_fk_idx on public.media_assets (album_id);

commit;
