"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { mediaTypes, mediaUploadLimit, mediaUploadLimitGiB, type MediaUploadTicket } from "@/lib/media-formats";

const api = "/band/media/api";
const button = "rounded-lg bg-stone-800 px-4 py-2 font-bold hover:bg-stone-700 disabled:opacity-50";

async function send<T = unknown>(body: object): Promise<T> {
  const response = await fetch(api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Media request failed.");
  return result;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Media request failed.";
}

type Folder = { id: string; name: string };

function FolderSelect({ folders, folderId }: { folders: Folder[]; folderId?: string | null }) {
  return (
    <label className="grid gap-1">Folder
      <select name="folderId" defaultValue={folderId ?? ""} className="max-w-full rounded bg-stone-800 p-2">
        <option value="">Unfiled</option>
        {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select>
    </label>
  );
}

export function AlbumForm({ shows, folders, folderId }: {
  shows: { id: string; title: string }[];
  folders: Folder[];
  folderId?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    try {
      const pickedFolder = String(data.get("folderId") ?? "");
      const { id } = await send<{ id: string }>({
        action: "album", name: data.get("name"), showId: data.get("show"), folderId: pickedFolder,
      });
      form.reset();
      router.push(`/band/media?album=${id}&folder=${pickedFolder || "unfiled"}`);
      router.refresh();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-xl border border-stone-800 bg-stone-900 p-4">
      <summary className="cursor-pointer font-bold">Create album</summary>
      <form onSubmit={create} className="mt-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1">Album name<input required name="name" maxLength={100} className="rounded bg-stone-800 p-2" /></label>
        <label className="grid gap-1">Linked show
          <select name="show" className="max-w-full rounded bg-stone-800 p-2">
            <option value="">No show</option>
            {shows.map((show) => <option key={show.id} value={show.id}>{show.title}</option>)}
          </select>
        </label>
        <FolderSelect folders={folders} folderId={folderId} />
        <button disabled={busy} className={button}>Create</button>
      </form>
      {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
    </details>
  );
}

export function FolderForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const { id } = await send<{ id: string }>({ action: "folder", name: new FormData(form).get("name") });
      form.reset();
      router.push(`/band/media?folder=${id}`);
      router.refresh();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-xl border border-stone-800 bg-stone-900 p-4">
      <summary className="cursor-pointer font-bold">Create folder</summary>
      <form onSubmit={create} className="mt-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1">Folder name
          <input required name="name" maxLength={100} className="rounded bg-stone-800 p-2" />
        </label>
        <button disabled={busy} className={button}>Create folder</button>
      </form>
      {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
    </details>
  );
}

export function AlbumSettings({ album, folders, folderFilter }: {
  album: { id: string; name: string; folder_id: string | null };
  folders: Folder[];
  folderFilter: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(action: "moveAlbum" | "deleteAlbum", folderId = "") {
    setBusy(true);
    setError("");
    try {
      await send({ action, id: album.id, folderId });
      const query = action === "moveAlbum"
        ? new URLSearchParams({ album: album.id, folder: folderId || "unfiled" })
        : new URLSearchParams({ folder: folderFilter });
      router.replace(`/band/media?${query}`);
      router.refresh();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-xl border border-stone-800 bg-stone-900 p-4">
      <summary className="cursor-pointer font-bold">Manage album · {album.name}</summary>
      <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        void save("moveAlbum", String(new FormData(event.currentTarget).get("folderId") ?? ""));
      }}>
        <FolderSelect folders={folders} folderId={album.folder_id} />
        <button disabled={busy} className={button}>Move album</button>
      </form>
      <button disabled={busy} className="mt-4 font-bold text-red-300 hover:underline disabled:opacity-50"
        onClick={() => {
          if (window.confirm(`Delete the empty album "${album.name}"?`)) void save("deleteAlbum");
        }}>Delete empty album</button>
      {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
    </details>
  );
}

type Upload = { key: string; file: File; status: "queued" | "uploading" | "finishing" | "done" | "failed" | "cancelled"; progress: number; error?: string };

function put(url: string, data: Blob, type: string | undefined, signal: AbortSignal, onProgress: (bytes: number) => void) {
  return new Promise<string>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Upload cancelled."));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = 900000;
    if (type) xhr.setRequestHeader("Content-Type", type);
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader("ETag") ?? "");
      else reject(new Error(`R2 rejected the upload (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Could not reach R2. Check the connection and bucket CORS configuration."));
    xhr.ontimeout = () => reject(new Error("The upload timed out."));
    xhr.onabort = () => reject(new Error("Upload cancelled."));
    xhr.send(data);
  });
}

export function MediaUpload({ albumId }: { albumId: string }) {
  const router = useRouter();
  const queue = useRef<Upload[]>([]);
  const current = useRef<{ key: string; controller: AbortController } | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [running, setRunning] = useState(false);

  function update(key: string, patch: Partial<Upload>) {
    setUploads((items) => items.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  async function drain() {
    if (current.current) return;
    setRunning(true);
    while (queue.current.length) {
      const { key, file } = queue.current.shift()!;
      const type = file.type || Object.entries(mediaTypes).find(([, ext]) => file.name.toLowerCase().endsWith(ext))?.[0];
      if (!type || !Object.hasOwn(mediaTypes, type) || file.size === 0 || file.size > mediaUploadLimit) {
        update(key, { status: "failed", error: `Choose a supported, nonempty file up to ${mediaUploadLimitGiB} GiB.` });
        continue;
      }
      const controller = new AbortController();
      current.current = { key, controller };
      update(key, { status: "uploading", progress: 0, error: undefined });
      let id: string | undefined;
      try {
        const ticket = await send<MediaUploadTicket>({
          action: "start", albumId, name: file.name, type, size: file.size,
        });
        id = ticket.id;
        const etags: string[] = [];
        for (let index = 0; index < ticket.partCount; index++) {
          controller.signal.throwIfAborted();
          const url = ticket.url ?? (await send<{ url: string }>({ action: "part", id, partNumber: index + 1 })).url;
          const start = index * ticket.partSize;
          const blob = file.slice(start, start + ticket.partSize);
          const etag = await put(url, blob, ticket.url ? type : undefined, controller.signal,
            (bytes) => update(key, { progress: Math.round((start + bytes) * 100 / file.size) }));
          etags.push(etag);
        }
        controller.signal.throwIfAborted();
        update(key, { status: "finishing", progress: 100 });
        await send({ action: "finish", id, etags });
        update(key, { status: "done" });
        router.refresh();
      } catch (error) {
        let cleanupFailed = false;
        if (id) {
          await send({ action: "cancel", id }).catch(() => { cleanupFailed = true; });
        }
        update(key, {
          status: controller.signal.aborted ? "cancelled" : "failed",
          error: cleanupFailed ? `${message(error)} Upload cleanup could not be confirmed.` : message(error),
        });
      } finally {
        current.current = null;
      }
    }
    setRunning(false);
  }

  function add(files: File[]) {
    const additions = files.map((file): Upload => ({ key: crypto.randomUUID(), file, status: "queued", progress: 0 }));
    queue.current.push(...additions);
    setUploads((items) => [...items, ...additions]);
    void drain();
  }

  function cancel(key: string) {
    if (current.current?.key === key) {
      current.current.controller.abort();
      return;
    }
    queue.current = queue.current.filter((item) => item.key !== key);
    update(key, { status: "cancelled" });
  }

  return (
    <section className="space-y-3 rounded-xl border border-stone-800 bg-stone-900 p-4">
      <label className="grid gap-2 font-bold">Upload files
        <input type="file" multiple accept={Object.keys(mediaTypes).join(",")} className="max-w-full text-sm file:mr-3 file:rounded file:bg-stone-700 file:px-3 file:py-2 file:text-white"
          onChange={(event) => {
            add(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }} />
      </label>
      <p className="text-sm text-stone-400">Photos, supported videos, and PDFs up to {mediaUploadLimitGiB} GiB per file.</p>
      {uploads.length > 0 && (
        <ul className="space-y-2">
          {uploads.map((item) => (
            <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-stone-800 pt-2">
              <span className="max-w-full break-words">{item.file.name}</span>
              <span className="text-sm capitalize text-stone-400">{item.status}</span>
              {item.status === "uploading" && <progress value={item.progress} max={100} aria-label={`Upload progress for ${item.file.name}`} />}
              {["queued", "uploading"].includes(item.status) && <button className={button} onClick={() => cancel(item.key)}>Cancel</button>}
              {["failed", "cancelled"].includes(item.status) && (
                <button className={button} onClick={() => {
                  setUploads((items) => items.filter((entry) => entry.key !== item.key));
                  add([item.file]);
                }}>Retry</button>
              )}
              {item.error && <span className="text-sm text-red-300">{item.error}</span>}
            </li>
          ))}
        </ul>
      )}
      {!running && uploads.length > 0 && <button className={button} onClick={() => setUploads([])}>Clear upload history</button>}
    </section>
  );
}

export function FavoriteMedia({ id, selected }: { id: string; selected: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(selected);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await send({ action: "favorite", id, selected: !value });
      setValue(!value);
      router.refresh();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button disabled={busy} aria-pressed={value} onClick={toggle} className="text-stone-300 hover:text-white">
      {value ? "Favorited" : "Favorite"}
    </button>
    {error && <span role="alert" className="text-red-300">{error}</span>}
  </>;
}

export function RemoveMedia({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!window.confirm(`Permanently delete "${name}"?`)) return;
    setBusy(true);
    setError("");
    try {
      await send({ action: "delete", id });
      router.refresh();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button disabled={busy} onClick={remove} className="text-stone-400 hover:text-white disabled:opacity-50">Delete</button>
    {error && <span role="alert" className="text-red-300">{error}</span>}
  </>;
}
