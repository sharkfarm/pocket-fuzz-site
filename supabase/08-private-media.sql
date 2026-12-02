begin;

create table public.media_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'member'))
);

create table public.media_albums (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  show_id uuid references public.shows(id) on delete set null
);

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  album_id uuid not null references public.media_albums(id),
  uploader_id uuid references auth.users(id) on delete set null,
  name text not null,
  content_type text not null,
  bytes bigint not null check (bytes > 0),
  upload_id text,
  ready boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.media_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null references public.media_assets(id) on delete cascade,
  primary key (user_id, asset_id)
);

alter table public.media_favorites enable row level security;
revoke all on public.media_favorites from anon, authenticated;
grant select, insert, delete on public.media_favorites to service_role;

create index media_favorites_asset_idx on public.media_favorites (asset_id);

create index media_assets_album_idx
  on public.media_assets (album_id, created_at desc, id desc)
  where ready;

alter table public.media_members enable row level security;
alter table public.media_albums enable row level security;
alter table public.media_assets enable row level security;
revoke all on public.media_members, public.media_albums, public.media_assets
  from anon, authenticated;
grant select, insert, update, delete on public.media_members, public.media_albums,
  public.media_assets to service_role;

commit;
