const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { transpileModule, ModuleKind, ScriptTarget } = require("typescript");
const { S3Client } = require("@aws-sdk/client-s3");

const id = "040fd18a-15dc-47dd-8ca1-cac4e2791b55";
const url = "https://pocket-fuzz.example/band/media/api";

function load(status, db, userId = id, role = "member") {
  const source = readFileSync("app/band/media/api/route.ts", "utf8");
  const { outputText } = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } });
  const exports = {};
  const storage = () => ({
    client: new S3Client({
      endpoint: "https://example.r2.cloudflarestorage.com",
      region: "auto",
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      credentials: { accessKeyId: "local-test", secretAccessKey: "local-test" },
    }),
    bucket: "private-test",
  });
  const modules = {
    "@/lib/media-formats": { mediaTypes: { "image/jpeg": ".jpg" }, mediaUploadLimit: 1024 ** 3 },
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
  const signed = new URL(ticket.urls[0]);
  assert.equal(signed.pathname, `/private-test/library/${ticket.id}`);
  assert.equal(signed.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(signed.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host");
});

test("a media member cannot delete another uploader's file", async () => {
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { id, uploader_id: "another-user", ready: true } }),
  };
  const route = load(200, { from: () => query });
  assert.equal((await route.POST(post({ action: "delete", id }))).status, 404);
});
