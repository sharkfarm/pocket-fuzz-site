import { randomUUID } from "node:crypto";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getMediaAccess, getMediaStorage } from "@/lib/private-media";
import { mediaTypes, mediaUploadLimit } from "@/lib/media-formats";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const partSize = 64 * 1024 * 1024;
const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

async function withAccess(
  run: (access: Extract<Awaited<ReturnType<typeof getMediaAccess>>, { status: 200 }>) => Promise<Response>,
) {
  try {
    const access = await getMediaAccess();
    if (access.status !== 200) return json({ error: "Band media access required." }, access.status);
    return await run(access);
  } catch {
    return json({ error: "The media library could not complete this request." }, 503);
  }
}

export function GET(request: Request) {
  return withAccess(async ({ db }) => {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id || !uuid.test(id)) return json({ error: "Invalid file." }, 400);
    const { data: asset, error } = await db.from("media_assets")
      .select("id,name").eq("id", id).eq("ready", true).maybeSingle();
    if (error) throw error;
    if (!asset) return json({ error: "File unavailable." }, 404);

    const { client, bucket } = getMediaStorage();
    const disposition = searchParams.has("download")
      ? `attachment; filename*=UTF-8''${encodeURIComponent(asset.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`
      : "inline";
    const url = await getSignedUrl(client, new GetObjectCommand({
      Bucket: bucket, Key: `library/${id}`, ResponseContentDisposition: disposition,
      ResponseCacheControl: "private, no-store",
    }), { expiresIn: 900 });
    return new Response(null, { status: 307, headers: { ...privateHeaders, Location: url } });
  });
}

export function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") !== "same-origin" &&
      request.headers.get("origin") !== new URL(request.url).origin) {
    return Promise.resolve(json({ error: "Invalid request origin." }, 403));
  }

  return withAccess(async ({ db, userId, role }) => {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return json({ error: "Invalid request." }, 400);

    if (body.action === "album") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const showId = body.showId || null;
      if (!name || name.length > 100 || (showId && (typeof showId !== "string" || !uuid.test(showId)))) {
        return json({ error: "Enter a valid album name and show." }, 400);
      }
      const { data, error } = await db.from("media_albums").insert({ name, show_id: showId })
        .select("id").single();
      if (error) throw error;
      return json(data, 201);
    }

    if (body.action === "favorite") {
      if (typeof body.id !== "string" || !uuid.test(body.id) || typeof body.selected !== "boolean") {
        return json({ error: "Invalid favorite." }, 400);
      }
      const { data, error } = await db.from("media_assets").select("id").eq("id", body.id)
        .eq("ready", true).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "File unavailable." }, 404);
      const result = body.selected
        ? await db.from("media_favorites").upsert({ user_id: userId, asset_id: body.id }, { ignoreDuplicates: true })
        : await db.from("media_favorites").delete().eq("user_id", userId).eq("asset_id", body.id);
      if (result.error) throw result.error;
      return json({});
    }

    const { client, bucket } = getMediaStorage();
    if (body.action === "start") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const { type, size, albumId } = body;
      if (!name || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name) ||
          typeof type !== "string" || !Object.hasOwn(mediaTypes, type) ||
          !Number.isSafeInteger(size) || size <= 0 || size > mediaUploadLimit ||
          typeof albumId !== "string" || !uuid.test(albumId)) {
        return json({ error: "Choose a supported file under 1 GiB and a valid album." }, 400);
      }
      const id = randomUUID();
      const object = { Bucket: bucket, Key: `library/${id}` };
      const { error } = await db.from("media_assets").insert({
        id, album_id: albumId, uploader_id: userId, name, content_type: type, bytes: size,
      });
      if (error) throw error;

      let uploadId: string | undefined;
      try {
        if (size <= partSize) {
          const url = await getSignedUrl(client, new PutObjectCommand({ ...object, ContentType: type, ContentLength: size }),
            { expiresIn: 900, signableHeaders: new Set(["content-type", "content-length"]) });
          return json({ id, urls: [url], partSize });
        }
        const upload = await client.send(new CreateMultipartUploadCommand({ ...object, ContentType: type }));
        uploadId = upload.UploadId;
        if (!uploadId) throw new Error("Missing multipart upload ID.");
        const { error: saveError } = await db.from("media_assets").update({ upload_id: uploadId }).eq("id", id);
        if (saveError) throw saveError;
        const urls = await Promise.all(Array.from({ length: Math.ceil(size / partSize) }, (_, i) =>
          getSignedUrl(client, new UploadPartCommand({
            ...object, UploadId: uploadId, PartNumber: i + 1,
            ContentLength: Math.min(partSize, size - i * partSize),
          }), { expiresIn: 3600, signableHeaders: new Set(["content-length"]) })));
        return json({ id, urls, partSize });
      } catch (error) {
        if (uploadId) {
          await client.send(new AbortMultipartUploadCommand({ ...object, UploadId: uploadId })).catch(() => {});
        }
        await db.from("media_assets").delete().eq("id", id);
        throw error;
      }
    }

    if (typeof body.id !== "string" || !uuid.test(body.id)) return json({ error: "Invalid file." }, 400);
    const { data: asset, error } = await db.from("media_assets")
      .select("id, uploader_id, bytes, content_type, ready, upload_id").eq("id", body.id).maybeSingle();
    if (error) throw error;
    if (!asset || (asset.uploader_id !== userId && role !== "admin")) {
      return json({ error: "File unavailable." }, 404);
    }
    const object = { Bucket: bucket, Key: `library/${asset.id}` };

    if ((body.action === "cancel" && !asset.ready) || (body.action === "delete" && asset.ready)) {
      if (asset.upload_id && !asset.ready) {
        await client.send(new AbortMultipartUploadCommand({ ...object, UploadId: asset.upload_id }))
          .catch((error) => { if (error.name !== "NoSuchUpload") throw error; });
      }
      await client.send(new DeleteObjectCommand(object));
      const { error } = await db.from("media_assets").delete().eq("id", asset.id);
      if (error) throw error;
      return json({});
    }

    if (body.action !== "finish") return json({ error: "Unknown media action." }, 400);
    if (asset.ready) return json({});
    const head = await client.send(new HeadObjectCommand(object))
      .catch((error) => { if (error.$metadata?.httpStatusCode !== 404) throw error; return null; });
    if (!head && asset.upload_id) {
      const etags: unknown[] = Array.isArray(body.etags) ? body.etags : [];
      if (etags.length !== Math.ceil(asset.bytes / partSize) ||
          !etags.every((etag) => typeof etag === "string" && /^"?[0-9a-f]{32}"?$/i.test(etag))) {
        return json({ error: "Upload parts are incomplete. Check that R2 exposes ETag in CORS." }, 400);
      }
      await client.send(new CompleteMultipartUploadCommand({
        ...object, UploadId: asset.upload_id,
        MultipartUpload: { Parts: etags.map((etag, i) => ({ ETag: String(etag), PartNumber: i + 1 })) },
      }));
    }
    const uploaded = head ?? await client.send(new HeadObjectCommand(object));
    if (uploaded.ContentLength !== asset.bytes || uploaded.ContentType !== asset.content_type) {
      return json({ error: "Uploaded file did not match its registered size and format." }, 409);
    }
    const { error: updateError } = await db.from("media_assets").update({ ready: true, upload_id: null }).eq("id", asset.id);
    if (updateError) throw updateError;
    return json({});
  });
}
