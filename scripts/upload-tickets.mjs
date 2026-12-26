import { request } from "node:http";
import { once } from "node:events";
import { statSync } from "node:fs";
import {
  existsSync,
  readdirSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
import {
  cfg,
  clean,
  dir,
  owner,
  host,
  Client,
  run,
  start,
  stop,
  url,
} from "./fixture.mjs";

const uuid = () => crypto.randomUUID();
const file = (id) => dir + "/files/" + id;
const count = () => readdirSync(dir + "/files").length;
const endpoint = (name = "текст.txt", room = "general") =>
  url + "/api/v1/upload?room=" + room + "&name=" + encodeURIComponent(name);
const cancel = (c, ticket) => c.api("cancelUpload", { ticket });
async function upload(c, ticket, status = 200, body = "abc", name, room) {
  const res = await fetch(endpoint(name, room), {
    method: "POST",
    headers: { ...c.headers, "X-XCN-Upload": ticket },
    body,
  });
  const data = await res.json();
  assert.equal(res.status, status, JSON.stringify(data));
  return data.file;
}
async function until(check) {
  for (let n = 0; n < 100; n++) {
    if (check()) return;
    await pause(10);
  }
  assert.fail("timed out while inspecting upload files");
}
try {
  await start();
  assert.equal((await owner.sync()).uploadAPI, 1);
  const a = await new Client().join("Ника", "nika");
  const linked = await new Client().join("", "nika", true, a);
  const legacy = await owner.upload("general", "old.txt", "abc");
  await upload(a, "../unknown", 400);
  await a.api("cancelUpload", { ticket: legacy, file: legacy }, 400);
  assert(existsSync(file(legacy)));
  const padded = uuid();
  const spaced = await upload(a, padded, 200, "abc", "  пример.txt ");
  assert.equal(await upload(a, padded, 200, "abc", "  пример.txt "), spaced);
  await cancel(a, padded);
  const t = uuid();
  const ids = await Promise.all(Array.from({ length: 4 }, () => upload(a, t)));
  const fid = ids[0];
  assert(ids.every((id) => id === fid));
  await upload(a, t, 409, "abd");
  await upload(a, t, 409, "abc", "changed.txt");
  await upload(a, t, 409, "abc", undefined, a.uid);
  await until(() => count() === 2);
  assert.equal(await (await a.file(fid)).text(), "abc");
  await cancel(linked, t);
  await cancel(owner, t);
  assert(existsSync(file(fid)));
  assert.equal((await a.file(fid)).status, 200);
  assert.equal((await owner.file(fid)).status, 403);
  assert.equal(await upload(a, t.toUpperCase()), fid);
  console.log(
    "PASS retry after a lost reply, content and device checks, legacy uploads",
  );
  writeFileSync(file(fid) + ".jpg", "preview");
  const hostTicket = uuid();
  const hostFile = await upload(owner, hostTicket);
  await stop();
  await start({ ...cfg, create: false });
  await owner.sync();
  assert.equal(await upload(owner, hostTicket), hostFile);
  assert.equal(await upload(a, t), fid);
  assert.deepEqual(await cancel(a, t), { cancelled: true });
  assert.deepEqual(await cancel(a, t), { cancelled: true });
  assert(!existsSync(file(fid)) && !existsSync(file(fid) + ".jpg"));
  assert.equal((await a.file(fid)).status, 403);
  await upload(a, t, 409);
  await a.api("send", { room: "general", file: fid, cid: uuid() }, 403);
  const { seq } = await owner.send("", "general", { file: hostFile });
  assert.deepEqual(await cancel(owner, hostTicket), { cancelled: false });
  await upload(owner, hostTicket, 409);
  assert.equal(await (await a.file(hostFile)).text(), "abc");
  await owner.api("delete", { room: "general", seq });
  assert.deepEqual(await cancel(owner, hostTicket), { cancelled: false });
  assert(existsSync(file(hostFile)));
  console.log(
    "PASS restart, preview cleanup, terminal receipts, posted file protected after deletion",
  );

  const streamTicket = uuid(),
    n = count();
  const req = request(endpoint(), {
    method: "POST",
    headers: {
      ...a.headers,
      "X-XCN-Upload": streamTicket,
      "content-length": 6,
    },
  });
  const result = new Promise((resolve, reject) => {
    req.on("error", reject);
    req.on("response", (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
  });
  req.write("abc");
  await until(() => count() > n);
  await cancel(a, streamTicket);
  req.end("def");
  assert.equal(await result, 409);
  await until(() => count() === n);
  for (let i = 0; i < 16; i++) {
    const ticket = uuid(),
      id = await upload(a, ticket);
    const send = () =>
      fetch(url + "/api/v1", {
        method: "POST",
        headers: a.headers,
        body: JSON.stringify({
          op: "send",
          cid: uuid(),
          room: "general",
          file: id,
          text: "",
        }),
      });
    const [removed, published] =
      i % 2
        ? await Promise.all([cancel(a, ticket), send()])
        : (await Promise.all([send(), cancel(a, ticket)])).reverse();
    assert.equal(published.status, removed.cancelled ? 403 : 200);
    await published.json();
    assert.equal(existsSync(file(id)), !removed.cancelled);
    assert.equal((await owner.file(id)).status, removed.cancelled ? 403 : 200);
  }
  console.log(
    "PASS cancellation mid-stream and 16 concurrent send/cancel pairs",
  );
  const blocked = uuid(),
    waiting = file(await upload(a, blocked));
  mkdirSync(waiting + ".jpg");
  writeFileSync(waiting + ".jpg/other", "unrelated");
  await a.api("cancelUpload", { ticket: blocked }, 503);
  assert(existsSync(waiting));
  assert.equal((await a.file(waiting.split("/").at(-1))).status, 403);
  assert(existsSync(waiting + ".jpg/other"));
  await stop();
  renameSync(waiting + ".jpg", dir + "/unrelated");
  await start({ ...cfg, create: false });
  assert(!existsSync(waiting));
  assert(existsSync(file(hostFile)) && existsSync(file(legacy)));
  assert.deepEqual(await cancel(a, blocked), { cancelled: true });
  console.log(
    "PASS retry of interrupted disk cleanup on startup, unrelated entries preserved",
  );
  const savedTicket = uuid(),
    savedFile = await upload(a, savedTicket);
  const oldFiles = new Set(readdirSync(dir + "/files"));
  const interrupted = uuid();
  const partial = request(endpoint(), {
    method: "POST",
    headers: {
      ...a.headers,
      "X-XCN-Upload": interrupted,
      "content-length": 90000,
    },
  });
  partial.on("error", () => {});
  partial.write(Buffer.alloc(40000, 3));
  await until(() =>
    readdirSync(dir + "/files").some(
      (id) => !oldFiles.has(id) && statSync(file(id)).size > 0,
    ),
  );
  const closed = once(host.child, "exit");
  host.child.kill("SIGKILL");
  await closed;
  partial.destroy();
  await start({ ...cfg, create: false });
  assert.deepEqual(new Set(readdirSync(dir + "/files")), oldFiles);
  assert.equal(await upload(a, savedTicket), savedFile);
  const retryFile = await upload(a, interrupted, 200, Buffer.alloc(90000, 3));
  assert.equal(statSync(file(retryFile)).size, 90000);
  await cancel(a, interrupted);
  console.log(
    "PASS interrupted upload after helper crash, queued attachment retained and safe retry",
  );
  const raceTicket = uuid(),
    raceFile = await upload(a, raceTicket);
  const backup = dir + "/snapshot";
  const [snap] = await Promise.all([
    run({ dir, to: backup }),
    cancel(a, raceTicket),
  ]);
  assert(snap.ok, snap.error);
  assert(!existsSync(file(raceFile)));
  const sums = JSON.parse(readFileSync(backup + "/checksums.json"));
  assert.equal(
    existsSync(backup + "/files/" + raceFile),
    !!sums["files/" + raceFile],
  );
  assert((await run({ restore: backup, to: dir + "/restored" })).ok);
  assert(existsSync(dir + "/restored/files/" + legacy));
  console.log(
    "PASS consistent backup during cancellation and successful restore",
  );
} finally {
  await clean();
}
