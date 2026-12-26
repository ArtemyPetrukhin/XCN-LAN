import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { readdirSync } from "node:fs";
import { start, clean, owner, Client, url, dir } from "./fixture.mjs";

function png(animated) {
  const word = (n) => {
    const v = Buffer.alloc(4);
    v.writeUInt32BE(n);
    return v;
  };
  function block(name, ...pieces) {
    const body = Buffer.concat([Buffer.from(name), ...pieces]);
    return Buffer.concat([word(body.length - 4), body, word(crc32(body))]);
  }
  const w = 1152,
    h = 576;
  const raw = Buffer.alloc((4 * w + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = y * (w * 4 + 1) + 1 + x * 4;
      raw.set([x & 255, y & 255, (x ^ y) & 255, x < w / 2 ? 128 : 255], at);
    }
  const raster = deflateSync(raw);
  const data = [
    Buffer.from("89504e470d0a1a0a", "hex"),
    block("IHDR", word(w), word(h), Buffer.from([8, 6, 0, 0, 0])),
  ];
  const control = (n) =>
    block(
      "fcTL",
      word(n),
      word(w),
      word(h),
      word(0),
      word(0),
      Buffer.from([0, 1, 0, 4, 0, 0]),
    );
  if (animated) data.push(block("acTL", word(2), word(0)), control(0));
  data.push(block("IDAT", raster));
  if (animated) data.push(control(1), block("fdAT", word(2), raster));
  return Buffer.concat([...data, block("IEND")]);
}
const bytes = async (r) => Buffer.from(await r.arrayBuffer());
try {
  await start();
  const peer = await new Client().join("Дима", "dima");
  const room = (
    await owner.api("chat", { title: "Летние каникулы", ids: [peer.uid] })
  ).id;
  const image = await bytes(await fetch(url + "/wall-dune.jpg"));
  assert(image.length > 100000);
  const request = (who, id, suffix = "?preview&thumb", extra = {}) =>
    fetch(url + "/api/v1/file/" + id + suffix, {
      headers: { ...who.headers, ...extra },
    });
  const photo = await owner.upload(room, "Море.jpg", image);
  assert.equal((await request(peer, photo)).status, 403);
  await owner.send("", room, { file: photo });
  const before = readdirSync(dir + "/files");
  const responses = await Promise.all(
    Array.from({ length: 16 }, (_, n) => request(n % 2 ? owner : peer, photo)),
  );
  const previews = await Promise.all(
    responses.map(async (r) => {
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("Content-Type"), "image/jpeg");
      assert.match(r.headers.get("Content-Disposition"), /^inline/);
      assert.equal(r.headers.get("Cache-Control"), "no-store");
      return bytes(r);
    }),
  );
  const first = previews[0];
  assert(previews.every((b) => b.equals(first)));
  console.log("JPEG", image.length, "→", first.length, "bytes");
  if (process.platform === "darwin") assert(first.length < image.length / 2);
  assert.deepEqual(readdirSync(dir + "/files"), before);
  const range = await request(peer, photo, "?preview&thumb", {
    Range: "bytes=4-19",
  });
  assert.equal(range.status, 206);
  assert.deepEqual(await bytes(range), first.subarray(4, 20));
  for (const suffix of ["?preview", "?thumb", ""]) {
    const res = await request(peer, photo, suffix);
    assert.equal(res.status, 200);
    assert((await bytes(res)).equals(image));
    if (!suffix.includes("preview"))
      assert.match(res.headers.get("Content-Disposition"), /^attachment/);
  }
  console.log(
    "PASS simultaneous previews, no stored derivatives, range seek and exact original",
  );
  for (const motion of [false, true]) {
    const original = png(motion);
    const id = await owner.upload(room, "Волны.png", original);
    const res = await request(owner, id);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "image/png");
    const got = await bytes(res);
    console.log(
      motion ? "animated PNG" : "PNG",
      original.length,
      "→",
      got.length,
      "bytes",
    );
    if (motion || process.platform !== "darwin") assert(got.equals(original));
    else {
      assert(got.length < original.length);
      assert.equal(got.readUInt32BE(16), 880);
      assert.equal(got.readUInt32BE(20), 440);
      assert.equal(got[25], 6);
    }
  }
  const broken = Buffer.concat([
    Buffer.from("ffd8ff", "hex"),
    Buffer.alloc(93000),
  ]);
  const bad = await owner.upload(room, "Ошибка.jpg", broken);
  assert((await bytes(await request(owner, bad))).equals(broken));
  await owner.api("member", { room, id: peer.uid, role: "remove" });
  assert.equal((await request(peer, photo)).status, 403);
  assert.equal((await request(peer, photo, "?preview")).status, 403);
  assert((await bytes(await request(owner, photo))).equals(first));
  console.log(
    "PASS PNG transparency, animation, malformed file fallback and revocation despite warm cache",
  );
} finally {
  await clean();
}
