import { start, clean, owner, cfg, Client, url, ip } from "./fixture.mjs";
import { networkInterfaces } from "node:os";
import http from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
try {
  await start();
  const room = "general";
  const peer = await new Client().join("Лев", "lev");
  const same = Object.entries(networkInterfaces())
    .filter(([k]) => /^en\d+$/.test(k))
    .flatMap(([, v]) => v)
    .find(
      (x) =>
        x.family === "IPv4" &&
        x.address !== ip &&
        x.address.split(".").slice(0, 3).join(".") ===
          ip.split(".").slice(0, 3).join("."),
    );
  if (same) {
    const response = await new Promise((ok, no) => {
      const req = http
        .request(
          url + "/api/v1",
          { method: "POST", headers: peer.headers, localAddress: same.address },
          (r) => {
            let j = "";
            r.on("data", (d) => (j += d));
            r.on("end", () => ok(JSON.parse(j)));
          },
        )
        .on("error", no);
      req.end(
        JSON.stringify({
          op: "send",
          room,
          cid: crypto.randomUUID(),
          text: "Со второго адреса",
        }),
      );
    });
    assert.equal((await owner.sync()).messages[0].seq, response.seq);
    console.log("PASS host interface addresses", same.address, "→", ip);
  }
  const bytes = 50 * 1024 * 1024;
  const file = await peer.upload(room, "тест.bin", Buffer.alloc(bytes, 42));
  await peer.send("50 МиБ", room, { file });
  const response = await owner.file(file);
  assert.equal(+response.headers.get("content-length"), bytes);
  let n = 0;
  for await (const buf of response.body) n += buf.length;
  assert.equal(n, bytes);
  const req = http.request(url + "/api/v1/upload?room=general&name=large.bin", {
    method: "POST",
    headers: {
      ...peer.headers,
      "Content-Length": bytes + 1,
      Expect: "100-continue",
    },
  });
  req.flushHeaders();
  let [reject] = await once(req, "response", {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(reject.statusCode, 413);
  req.destroy();
  console.log("PASS 50 MiB upload/download and 50 MiB + 1 rejection");
  for (let i = 0; i < 64; i++) await peer.send("Проверка №" + i);
  const page = (await peer.sync()).messages.filter((x) => x.room === "general");
  assert.equal(page.length, 60);
  const prev = await peer.api("history", { room, before: page.at(-1).seq });
  assert(prev.messages.every((m) => m.seq < page.at(-1).seq));
  assert(prev.messages.length >= 5);
  const other = await new Client().join("", "lev", true, peer);
  await peer.api("prefs", {
    key: "folders",
    value: [{ id: "all", title: "Все", ids: [], sort: 0, hide: false }],
  });
  await peer.api("save", {
    room: peer.uid,
    seq: page[0].seq,
    cid: crypto.randomUUID(),
  });
  await peer.api("ack", { room, seq: page[0].seq, read: true });
  const synced = await other.sync();
  assert.equal(synced.settings.folders[0].title, "Все");
  assert(synced.messages.some((m) => m.original === page[0].seq));
  assert.equal(synced.rooms.find((x) => x.id === room).seen, page[0].seq);
  console.log("PASS pagination, linked profile folders / saves / reads");
} finally {
  await clean();
}
