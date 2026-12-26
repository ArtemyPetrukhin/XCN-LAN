import assert from "node:assert/strict";
import { request } from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { start, owner, Client, clean, url } from "./fixture.mjs";

const raw = (path, headers = {}, method = "GET") =>
  new Promise((resolve, reject) => {
    const req = request(url + path, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (b) => chunks.push(b));
      res.on("end", () =>
        resolve({
          headers: res.headers,
          status: res.statusCode,
          data: Buffer.concat(chunks),
        }),
      );
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
const get = (path, encoding, extra) =>
  raw(path, { "Accept-Encoding": encoding, ...extra });
try {
  await start();
  await owner.sync();
  const root = await get("/", "gzip, br");
  assert.equal(root.status, 200);
  assert.equal(root.headers["cache-control"], "no-store");
  assert(
    root.headers["content-security-policy"].includes("frame-ancestors 'none'"),
  );
  const urls = [
    ...new Set(
      Array.from(
        root.data.toString().matchAll(/"(\/assets\/[^"]+\.(?:js|css))"/g),
        (m) => m[1],
      ),
    ),
  ];
  assert(urls.length >= 2);
  let decoded = 0,
    gzip = 0,
    br = 0;
  for (const asset of urls) {
    const identity = await get(asset, "identity");
    assert.equal(identity.status, 200);
    assert.equal(identity.headers["content-encoding"], undefined);
    assert.match(identity.headers["cache-control"], /private/);
    assert.match(identity.headers["cache-control"], /immutable/);
    assert.match(identity.headers.vary, /Accept-Encoding/i);
    assert(identity.headers.etag);
    assert.match(
      identity.headers["content-type"],
      asset.endsWith(".js") ? /javascript/ : /text\/css/,
    );
    decoded += identity.data.length;
    for (const [accept, expected] of [
      ["gzip, deflate, br", "br"],
      ["gzip", "gzip"],
      ["BR;q=0.3, GZip; q=0.9", "gzip"],
      ["gzip;q=0, br;q=0", null],
      ["br;q=0, gzip;q=0.7", "gzip"],
      ["identity;q=1, br;q=0.2", null],
      ["*;q=0.5, br;q=0, identity;q=0", "gzip"],
      ["zstd", null],
    ]) {
      const r = await get(asset, accept);
      assert.equal(r.status, 200);
      assert.equal(
        r.headers["content-encoding"],
        expected || undefined,
        accept,
      );
      assert.equal(Number(r.headers["content-length"]), r.data.length);
      assert.equal(r.headers["content-type"], identity.headers["content-type"]);
      assert.deepEqual(
        expected === "br"
          ? brotliDecompressSync(r.data)
          : expected === "gzip"
            ? gunzipSync(r.data)
            : r.data,
        identity.data,
      );
      if (expected) assert.notEqual(r.headers.etag, identity.headers.etag);
      if (accept === "gzip") gzip += r.data.length;
      if (accept === "gzip, deflate, br") br += r.data.length;
    }
    const r = await get(asset, "gzip");
    const head = await raw(asset, { "Accept-Encoding": "gzip" }, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.data.length, 0);
    assert.equal(head.headers["content-length"], r.headers["content-length"]);
    assert.equal(head.headers["content-encoding"], "gzip");
    const hit = await get(asset, "gzip", { "If-None-Match": r.headers.etag });
    assert.equal(hit.status, 304);
    assert.equal(hit.headers.etag, r.headers.etag);
    assert.match(hit.headers["cache-control"], /private/);
    assert.equal(hit.data.length, 0);
    assert.equal(
      (await get(asset, "identity", { "If-None-Match": r.headers.etag }))
        .status,
      200,
    );
    const range = await get(asset, "gzip, br", { Range: "bytes=0-23" });
    assert.equal(range.status, 206);
    assert.deepEqual(range.data, identity.data.subarray(0, 24));
    for (const [code, res] of [
      [405, await raw(asset, {}, "POST")],
      [406, await get(asset, "gzip;q=0, br;q=0, identity;q=0")],
      [406, await get(asset, "*;q=0")],
      [412, await get(asset, "gzip", { "If-Match": '"missing"' })],
      [416, await get(asset, "gzip", { Range: "bytes=99999999-" })],
    ]) {
      assert.equal(res.status, code);
      assert.equal(res.headers["cache-control"], "no-store");
      assert.equal(res.headers["content-encoding"], undefined);
      assert.equal(res.headers.etag, undefined);
    }
    for (const ext of [".gz", ".br"]) {
      const direct = await raw(asset + ext);
      assert.equal(direct.status, 404);
      assert.equal(direct.headers["cache-control"], "no-store");
    }
  }
  assert(br < decoded * 0.6 && gzip < decoded * 0.6);
  console.log(
    "PASS matching bytes, gzip, Brotli, weighted negotiation, HEAD, range, validators. Boot bytes",
    { decoded, gzip, br },
  );
  const entry = urls.find(
    (path) => path.includes("/index-") && path.endsWith(".js"),
  );
  const source = (await get(entry, "identity")).data.toString();
  const extra = source.match(
    /import\("\.\/(WallpaperPlayer-[-A-Za-z0-9_]+\.js)"\)/,
  )?.[1];
  assert(extra, "expected a separate wallpaper chunk");
  const lazy = "/assets/" + extra;
  const player = await get(lazy, "br");
  assert.equal(player.status, 200);
  assert.equal(player.headers["content-encoding"], "br");
  assert.match(player.headers["cache-control"], /immutable/);
  assert.deepEqual(
    brotliDecompressSync(player.data),
    (await get(lazy, "identity")).data,
  );
  for (const path of [
    "/assets/",
    "/assets/missing-Ab123456.js",
    "/no-such-page",
  ]) {
    const missing = await get(path, "gzip, br");
    assert.equal(missing.status, 404);
    assert.equal(missing.headers["cache-control"], "no-store");
  }
  for (const path of ["/wall-dune.jpg", "/law-5.png", "/wordmark-green.svg"]) {
    const r = await get(path, "gzip, br");
    assert.equal(r.status, 200, path);
    assert(r.headers.etag);
    assert.match(r.headers["cache-control"], /private/);
    assert.doesNotMatch(r.headers["cache-control"], /immutable/);
    const hit = await get(path, "gzip, br", {
      "If-None-Match": r.headers.etag,
    });
    assert.equal(hit.status, 304);
    assert.equal(hit.headers.etag, r.headers.etag);
    assert.match(hit.headers["cache-control"], /private/);
    assert.equal(hit.data.length, 0);
  }
  const packs = JSON.parse((await raw("/sticker-packs.json")).data.toString());
  for (const [group, images] of [
    ...packs.map(({ id, labels }) => [
      id,
      labels.map((_, i) => id + "-" + (i + 1) + ".png"),
    ]),
    [
      "wall",
      ["dune", "sumi", "chrome", "grove"].map(
        (name) => "wall-" + name + ".jpg",
      ),
    ],
  ]) {
    let previewBytes = 0,
      originalBytes = 0;
    for (const image of images) {
      const original = await raw("/" + image);
      const preview = await raw("/preview-" + image);
      assert.equal(original.status, 200);
      assert.equal(preview.status, 200);
      assert.equal(
        preview.headers["content-type"],
        original.headers["content-type"],
      );
      assert.notEqual(preview.headers.etag, original.headers.etag);
      assert.match(preview.headers["cache-control"], /must-revalidate/);
      if (image.endsWith(".png")) {
        assert.equal(preview.data[25], 6);
        assert.equal(preview.data.readUInt32BE(16), 208);
        assert.equal(preview.data.readUInt32BE(20), 208);
      }
      previewBytes += preview.data.length;
      originalBytes += original.data.length;
    }
    assert(previewBytes < originalBytes * 0.4);
    console.log(
      "PASS",
      group,
      "preview bytes",
      previewBytes,
      "original",
      originalBytes,
    );
  }
  const member = await new Client().join("Лиза", "liza");
  const id = await member.upload(
    "general",
    "записка.txt",
    Buffer.from("Документ в локальной сети"),
  );
  await member.send("План", "general", { file: id });
  for (const path of ["/health", "/api/v1/file/" + id]) {
    const r = await raw(path, {
      ...member.headers,
      "Accept-Encoding": "gzip, br",
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(r.headers["content-encoding"], undefined);
    assert.equal(r.headers.etag, undefined);
  }
  const sync = await fetch(url + "/api/v1", {
    method: "POST",
    headers: member.headers,
    body: JSON.stringify({ op: "sync" }),
  });
  assert.equal(sync.status, 200);
  assert.equal(sync.headers.get("cache-control"), "no-store");
  assert.equal(sync.headers.get("content-encoding"), null);
  assert.equal(sync.headers.get("etag"), null);
  assert((await sync.json()).me);
  console.log(
    "PASS built-in media validation, no store on index, health, history, private files and missing assets",
  );
} finally {
  await clean();
}
