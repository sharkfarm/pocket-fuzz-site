import Link from "next/link";
import { redirect } from "next/navigation";
import { getMediaAccess } from "@/lib/private-media";
import { AlbumForm, AlbumSettings, FavoriteMedia, FolderForm, MediaUpload, RemoveMedia } from "./media-controls";

const pageSize = 24;

export default async function BandMediaPage({ searchParams }: {
  searchParams: Promise<{ album?: string; folder?: string; q?: string; page?: string; sort?: string; kind?: string; favorites?: string }>;
}) {
  const access = await getMediaAccess().catch(() => null);
  if (access?.status === 401) redirect("/admin/login");
  if (!access || access.status !== 200) {
    return <main className="mx-auto max-w-5xl p-6">
      <h1 className="text-3xl font-black">Band Media</h1>
      <p className="mt-4">{access ? "Your account does not have Band Media access." : "Band Media is temporarily unavailable."}</p>
    </main>;
  }

  const { db, userId, role } = access;
  const query = await searchParams;
  const [albumResult, showResult, folderResult] = await Promise.all([
    db.from("media_albums").select("id,name,folder_id").order("name").order("id"),
    db.from("shows").select("id,title:show_name").order("show_name"),
    db.from("media_folders").select("id,name").order("name"),
  ]);
  const folders = folderResult.data ?? [];
  const folderFilter = query.folder === "unfiled" || folders.some((folder) => folder.id === query.folder)
    ? query.folder ?? ""
    : "";
  const albums = (albumResult.data ?? []).filter((album) =>
    !folderFilter || (album.folder_id ?? "unfiled") === folderFilter);
  const selected = albums.find((album) => album.id === query.album) ?? albums[0];
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const page = Math.max(1, Math.min(10000, parseInt(query.page ?? "", 10) || 1));
  const sort = query.sort === "name" ? "name" : "created_at";
  const kind = typeof query.kind === "string" && ["image", "video", "application"].includes(query.kind) ? query.kind : "";
  const offset = (page - 1) * pageSize;

  const favoritesOnly = query.favorites === "1";
  const relation = favoritesOnly ? "media_favorites!inner(user_id)" : "media_favorites(user_id)";
  let assetQuery = db.from("media_assets").select(`id,name,bytes,content_type,uploader_id,${relation}`)
    .eq("media_favorites.user_id", userId)
    .eq("album_id", selected?.id ?? "00000000-0000-0000-0000-000000000000").eq("ready", true);
  if (search) assetQuery = assetQuery.ilike("name", `%${search.replace(/[\\%_*]/g, "\\$&")}%`);
  if (kind) assetQuery = assetQuery.like("content_type", `${kind}/%`);
  const assetResult = await assetQuery.order(sort, { ascending: sort === "name" })
    .order("id").range(offset, offset + pageSize);
  const assets = assetResult.data ?? [];
  const current = new URLSearchParams({ folder: folderFilter, album: selected?.id ?? "", q: search, sort, kind, favorites: favoritesOnly ? "1" : "" });

  return (
    <main className="min-h-screen bg-stone-950 px-4 py-10 text-stone-100 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {role === "admin" && (
          <Link href="/admin" className="inline-block font-bold text-red-300 hover:underline">Back to Admin</Link>
        )}
        <h1 className="text-4xl font-black uppercase">Band Media</h1>
        {albumResult.error && <p role="alert" className="rounded-lg bg-red-950 p-4">Albums could not be loaded.</p>}
        {folderResult.error && <p role="alert" className="rounded-lg bg-red-950 p-4">Folders could not be loaded.</p>}
        {showResult.error && <p role="alert" className="rounded-lg bg-red-950 p-4">The linked show list could not be loaded.</p>}
        {assetResult.error && selected && <p role="alert" className="rounded-lg bg-red-950 p-4">Files could not be loaded for this album.</p>}
        <nav aria-label="Album folders" className="flex flex-wrap gap-2">
          {[{ id: "", name: "All albums" }, { id: "unfiled", name: "Unfiled" }, ...folders].map((folder) => (
            <Link key={folder.id} href={folder.id ? `?folder=${folder.id}` : "/band/media"}
              aria-current={folderFilter === folder.id ? "page" : undefined}
              className={`max-w-full break-words rounded-lg px-4 py-2 font-bold ${folderFilter === folder.id ? "bg-red-800" : "bg-stone-800 hover:bg-stone-700"}`}>
              {folder.name}
            </Link>
          ))}
        </nav>
        {role === "admin" && <FolderForm />}
        <AlbumForm key={folderFilter} shows={showResult.data ?? []} folders={folders}
          folderId={folderFilter === "unfiled" ? undefined : folderFilter} />
        {selected ? (
          <>
            <form className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="folder" value={folderFilter} />
              <label className="grid gap-1">Album
                <select name="album" defaultValue={selected.id} className="rounded bg-stone-800 p-2">
                  {albums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}
                </select>
              </label>
              <label className="grid gap-1">Search filenames
                <input name="q" defaultValue={search} maxLength={100} className="rounded bg-stone-800 p-2" />
              </label>
              <label className="grid gap-1">Type
                <select name="kind" defaultValue={kind} className="rounded bg-stone-800 p-2">
                  <option value="">All files</option><option value="image">Photos</option>
                  <option value="video">Videos</option><option value="application">PDFs</option>
                </select>
              </label>
              <label className="grid gap-1">Sort
                <select name="sort" defaultValue={sort} className="rounded bg-stone-800 p-2">
                  <option value="created_at">Newest</option><option value="name">Filename</option>
                </select>
              </label>
              <label className="flex items-center gap-2 py-2">
                <input type="checkbox" name="favorites" value="1" defaultChecked={favoritesOnly} /> Favorites only
              </label>
              <button className="rounded bg-stone-800 px-4 py-2 font-bold">Apply</button>
            </form>
            {role === "admin" && <AlbumSettings key={`${selected.id}:${selected.folder_id}`} album={selected}
              folders={folders} folderFilter={folderFilter} />}
            <MediaUpload key={selected.id} albumId={selected.id} />
            {!assetResult.error && assets.length === 0 && <p className="text-stone-300">No files match this view.</p>}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {assets.slice(0, pageSize).map((asset) => {
                const url = `/band/media/api?id=${asset.id}`;
                return (
                  <article key={asset.id} className="min-w-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-900">
                    {asset.content_type.startsWith("image/") && (
                      <a href={url} target="_blank" rel="noreferrer" aria-label={`Open ${asset.name}`} className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element -- private originals use an authenticated URL */}
                        <img src={url} alt="" loading="lazy" className="aspect-video w-full bg-black object-contain" />
                      </a>
                    )}
                    {asset.content_type.startsWith("video/") && (
                      <video src={url} controls preload="none" className="aspect-video w-full bg-black" aria-label={asset.name} />
                    )}
                    <div className="space-y-2 p-4">
                      <h2 className="break-words font-bold">{asset.name}</h2>
                      <p className="text-sm text-stone-400">{(asset.bytes / 1024 / 1024).toFixed(2)} MiB</p>
                      <div className="flex flex-wrap gap-4">
                        <a href={`${url}&download=1`} className="font-bold text-red-300 hover:underline">Download original</a>
                        <FavoriteMedia id={asset.id} selected={asset.media_favorites.length > 0} />
                        {(role === "admin" || userId === asset.uploader_id) && <RemoveMedia id={asset.id} name={asset.name} />}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            <nav aria-label="Media pages" className="flex gap-4">
              {page > 1 && <Link href={`?${current}&page=${page - 1}`}>Previous page</Link>}
              {assets.length > pageSize && <Link href={`?${current}&page=${page + 1}`}>Next page</Link>}
            </nav>
          </>
          ) : !albumResult.error && <p className="text-stone-300">No albums here yet. Create or move an album to get started.</p>}
      </div>
    </main>
  );
}
