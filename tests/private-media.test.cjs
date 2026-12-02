const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { transpileModule, ModuleKind, ScriptTarget } = require("typescript");
const { S3Client } = require("@aws-sdk/client-s3");

const id = "040fd18a-15dc-47dd-8ca1-cac4e2791b55";
const url = "https://pocket-fuzz.example/band/media/api";

function load(status, db, userId = id, role = "member", send) {
  const source = readFileSync("app/band/media/api/route.ts", "utf8");
  const { outputText } = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } });
  const exports = {};
  const storage = () => {
    const client = new S3Client({
      endpoint: "https://example.r2.cloudflarestorage.com",
      region: "auto",
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      credentials: { accessKeyId: "local-test", secretAccessKey: "local-test" },
    });
    if (send) client.send = send;
    return { client, bucket: "private-test" };
  };
  const modules = {
    "@/lib/media-formats": { mediaTypes: { "image/jpeg": ".jpg", "video/mp4": ".mp4" }, mediaUploadLimit: 50 * 1024 ** 3, mediaUploadLimitGiB: 50 },
    "@/lib/private-media": { getMediaAccess: async () => ({ status, db, userId, role }), getMediaStorage: storage },
  };
  new Function("exports", "require", outputText)(exports, (name) => modules[name] ?? require(name));
  return exports;
}

function post(body, origin = new URL(url).origin) {
  return new Request(url, {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("anonymous and nonmembers cannot obtain signed downloads or upload URLs", async () => {
  for (const status of [401, 403]) {
    const route = load(status);
    const download = await route.GET(new Request(`${url}?id=${id}`));
    assert.equal(download.status, status);
    assert.equal(download.headers.has("location"), false);
    assert.equal((await route.POST(post({ action: "start" }))).status, status);
  }
});

test("cross-origin writes are rejected and unsupported uploads never insert a row", async () => {
  const route = load(200);
  assert.equal((await route.POST(post({ action: "album" }, "https://outside.example"))).status, 403);
  for (const type of ["text/html", "constructor"]) {
    assert.equal((await route.POST(post({ action: "start", name: "x", albumId: id, size: 15, type }))).status, 400);
  }
});

test("direct uploads sign a server-generated object key, content type and exact length", async () => {
  let record;
  const route = load(200, {
    from(table) {
      assert.equal(table, "media_assets");
      return { insert: async (row) => { record = row; return {}; } };
    },
  });
  const response = await route.POST(post({ action: "start", name: "photo.jpg", albumId: id, size: 150, type: "image/jpeg" }));
  const ticket = await response.json();
  assert.equal(response.status, 200, ticket.error);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.notEqual(ticket.id, id);
  assert.equal(record.uploader_id, id);
  const signed = new URL(ticket.url);
  assert.equal(signed.pathname, `/private-test/library/${ticket.id}`);
  assert.equal(signed.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(signed.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host");
});

test("a 2 GiB video opens a multipart session and signs only the requested part", async () => {
  const size = 2 * 1024 ** 3 + 123;
  let asset;
  const db = {
    from: () => ({
      insert: async (row) => { asset = row; return {}; },
      update: (row) => ({ eq: async () => { Object.assign(asset, row); return {}; } }),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: asset }) }) }),
    }),
  };
  const route = load(200, db, id, "member", async (command) => {
    assert.equal(command.constructor.name, "CreateMultipartUploadCommand");
    assert.equal(command.input.ContentType, "video/mp4");
    return { UploadId: "test-upload" };
  });
  const response = await route.POST(post({ action: "start", albumId: id, name: "concert.mp4", size, type: "video/mp4" }));
  const ticket = await response.json();
  assert.equal(response.status, 200, ticket.error);
  assert.equal(ticket.partCount, 33);
  assert.equal(ticket.url, undefined);
  assert.equal(asset.bytes, size);
  const part = await route.POST(post({ action: "part", id: ticket.id, partNumber: 33 }));
  assert.equal(part.status, 200);
  const signed = new URL((await part.json()).url);
  assert.equal(signed.searchParams.get("partNumber"), "33");
  assert.equal(signed.searchParams.get("uploadId"), "test-upload");
  assert.equal(signed.searchParams.get("X-Amz-SignedHeaders"), "content-length;host");
  assert.equal((await route.POST(post({ action: "part", id: ticket.id, partNumber: 34 }))).status, 400);
  const otherAdmin = load(200, db, "another-user", "admin");
  assert.equal((await otherAdmin.POST(post({ action: "part", id: ticket.id, partNumber: 1 }))).status, 404);
});

test("folder creation, album moves, and album deletion are admin-only", async () => {
  const route = load(200);
  for (const action of ["folder", "moveAlbum", "deleteAlbum"]) {
    assert.equal((await route.POST(post({ action, id }))).status, 403);
  }
});

test("album deletion surfaces the database protection for albums with assets", async () => {
  const query = {
    delete: () => query,
    eq: (field, value) => {
      assert.equal(field, "id");
      assert.equal(value, id);
      return query;
    },
    select: () => query,
    maybeSingle: async () => ({ error: { code: "23503" } }),
  };
  const route = load(200, { from: (table) => {
    assert.equal(table, "media_albums");
    return query;
  } }, id, "admin");
  const response = await route.POST(post({ action: "deleteAlbum", id }));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Only empty albums/);
});

test("a media member cannot delete another uploader's file", async () => {
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { id, uploader_id: "another-user", ready: true } }),
  };
  const route = load(200, { from: () => query });
  assert.equal((await route.POST(post({ action: "delete", id }))).status, 404);
});
