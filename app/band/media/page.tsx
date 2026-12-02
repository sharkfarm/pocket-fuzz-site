import Link from "next/link";
import { redirect } from "next/navigation";
import { getMediaAccess } from "@/lib/private-media";
import { AlbumForm, AlbumSettings, FavoriteMedia, FolderForm, MediaUpload, RemoveMedia } from "./media-controls";

const pageSize = 24;

export default async function BandMediaPage({ searchParams }: {
  searchParams: Promise<{ album?: string; folder?: string; q?: string; page?: string; sort?: string; kind?: string; favorites?: string }>;
}) {
  const access = await getMediaAccess().catch(() => null);
  if (access?.status === 401) redirect("/admin/login?next=media");
  if (!access || access.status !== 200) {
    return <main className="mx-auto max-w-5xl p-6">
      <h1 className="text-3xl font-black">Band Media</h1>
      <p className="mt-4">{access ? "Your account does not have Band Media access." : "Band Media is temporarily unavailable."}</p>
    </main>;
  }

  const { db, userId, role, isSiteAdmin } = access;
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
  const allAlbums = albumResult.data ?? [];
  const albums = allAlbums.filter((album) =>
    !folderFilter || (album.folder_id ?? "unfiled") === folderFilter);
  const selected = albums.find((album) => album.id === query.album);
  const folderCounts = new Map<string, number>();
  for (const album of allAlbums) {
    const id = album.folder_id ?? "unfiled";
    folderCounts.set(id, (folderCounts.get(id) ?? 0) + 1);
  }
  const activeFolder = folders.find((folder) => folder.id === folderFilter);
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
  const assetResult = selected
    ? await assetQuery.order(sort, { ascending: sort === "name" }).order("id").range(offset, offset + pageSize)
    : { data: [], error: null };
  const assets = assetResult.data ?? [];
  const current = new URLSearchParams({ folder: folderFilter, album: selected?.id ?? "", q: search, sort, kind, favorites: favoritesOnly ? "1" : "" });

  return (
    <main className="min-h-screen bg-stone-950 px-4 py-10 text-stone-100 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {isSiteAdmin && <Link href="/admin" className="font-bold text-red-300 hover:underline">Back to Admin</Link>}
          <form action="/admin/logout" method="post" className="ml-auto">
            <input type="hidden" name="next" value="media" />
            <button className="font-bold text-stone-300 hover:text-white">Sign out</button>
          </form>
        </div>
        <h1 className="text-4xl font-black uppercase">Band Media</h1>
        {albumResult.error && <p role="alert" className="rounded-lg bg-red-950 p-4">Albums could not be loaded.</p>}
        {folderResult.error && <p role="alert" className="rounded-lg bg-red-950 p-4">Folders could not be loaded.</p>}
        {showResult.error && <p role="alert" className="rounded-lg bg-red-950 p-4">The linked show list could not be loaded.</p>}
        {assetResult.error && selected && <p role="alert" className="rounded-lg bg-red-950 p-4">Files could not be loaded for this album.</p>}
        <section aria-labelledby="media-folders" className="space-y-3">
          <h2 id="media-folders" className="text-xl font-black">Folders</h2>
          <nav aria-label="Album folders" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {[{ id: "", name: "All albums" }, { id: "unfiled", name: "Unfiled" }, ...folders].map((folder) => {
              const count = folder.id ? folderCounts.get(folder.id) ?? 0 : allAlbums.length;
              return (
                <Link key={folder.id} href={folder.id ? `?folder=${folder.id}` : "/band/media"}
                  aria-current={folderFilter === folder.id ? "page" : undefined}
                  className={`min-w-0 rounded-xl border p-4 ${folderFilter === folder.id ? "border-red-500 bg-red-950" : "border-stone-800 bg-stone-900 hover:border-stone-500"}`}>
                  <span className="block break-words font-bold">{folder.name}</span>
                  <span className="mt-1 block text-sm text-stone-300">{count} {count === 1 ? "album" : "albums"}</span>
                </Link>
              );
            })}
          </nav>
        </section>
        <section aria-labelledby="media-albums" className="space-y-3">
          <h2 id="media-albums" className="text-xl font-black">{activeFolder?.name ?? (folderFilter === "unfiled" ? "Unfiled albums" : "Albums")}</h2>
          {albums.length > 0 ? (
            <nav aria-label="Albums" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {albums.map((album) => (
                <Link key={album.id} href={`?${new URLSearchParams({ folder: folderFilter, album: album.id })}#album-files`}
                  aria-current={selected?.id === album.id ? "page" : undefined}
                  className={`min-w-0 break-words rounded-xl border p-4 font-bold ${selected?.id === album.id ? "border-red-500 bg-red-950" : "border-stone-800 bg-stone-900 hover:border-stone-500"}`}>
                  {album.name}
                </Link>
              ))}
            </nav>
          ) : !albumResult.error && <p className="text-stone-300">No albums in this view.</p>}
        </section>
        <details className="rounded-xl border border-stone-800 bg-stone-900 p-4">
          <summary className="cursor-pointer font-bold">Add and manage media</summary>
          <div className="mt-4 space-y-3">
            {role === "admin" && <FolderForm />}
            <AlbumForm key={folderFilter} shows={showResult.data ?? []} folders={folders}
              folderId={activeFolder?.id} />
            {selected ? (
              <>
                <MediaUpload key={selected.id} albumId={selected.id} />
                {role === "admin" && <AlbumSettings key={`${selected.id}:${selected.folder_id}`} album={selected}
                  folders={folders} folderFilter={folderFilter} />}
              </>
            ) : <p className="text-stone-300">Open an album to upload files or manage it.</p>}
          </div>
        </details>
        {selected && (
          <section id="album-files" aria-labelledby="album-files-heading" className="space-y-4">
            <h2 id="album-files-heading" className="text-2xl font-black">{selected.name}</h2>
            <form className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="folder" value={folderFilter} />
              <input type="hidden" name="album" value={selected.id} />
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
          </section>
        )}
      </div>
    </main>
  );
}
