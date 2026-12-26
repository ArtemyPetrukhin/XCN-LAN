import {
  start,
  stop,
  clean,
  owner,
  cfg,
  dir,
  Client,
  url,
  run,
} from "./fixture.mjs";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
try {
  await start();
  console.log("LAN", url);
  assert.equal((await fetch(url + "/health")).status, 200);
  let a = await new Client().join("Лев", "lev"),
    b = await new Client().join("Яна", "yana");
  let state = await a.sync();
  assert.equal(state.rooms.find((r) => r.id === "general").people.length, 3);
  let ws = await a.connect();
  await pause(60);
  let arrival = once(ws, "message", { signal: AbortSignal.timeout(2000) });
  let m = await owner.send("Есть связь");
  await arrival;
  assert.equal((await a.sync(state.cursor)).messages[0].seq, m.seq);
  ws.close();
  const cid = crypto.randomUUID();
  let retry = await a.send("Повтор", "general", { cid });
  assert.equal((await a.send("Повтор", "general", { cid })).seq, retry.seq);
  assert.equal(
    (await b.sync()).messages.filter((m) => m.cid === cid).length,
    1,
  );
  await b.api("join", { nick: "lev", name: "Другой" }, 409);
  const other = await new Client().join("", "lev", true, a);
  assert.equal(a.uid, other.uid);
  let linked = await other.connect();
  let closed = once(linked, "close", { signal: AbortSignal.timeout(2500) });
  await a.api("revoke", { id: other.device });
  await closed;
  await other.api("sync", {}, 401);
  const room = (await owner.api("chat", { ids: [a.uid] })).id;
  const file = await a.upload(room, "чай.txt", "lan-data");
  const { seq } = await a.send("личное", room, { file });
  assert.equal(await (await owner.file(file)).text(), "lan-data");
  assert.equal((await b.file(file)).status, 403);
  await b.api("history", { room, before: 1e6 }, 403);
  await b.api("save", { room: b.uid, seq, cid: crypto.randomUUID() }, 403);
  await a.api("save", { room: a.uid, seq, cid: crypto.randomUUID() });
  await a.api("prefs", { key: "folders", value: [{ title: "Тест" }] });
  await b.api("history", { room: a.uid, before: 1e6 }, 403);
  assert(!(await b.sync()).messages.some((x) => x.seq === seq));
  await owner.api("edit", { seq, room, text: "нет" }, 403);
  const conflict = await run({ ...cfg, create: false });
  assert(conflict.port && conflict.port !== cfg.port);
  await stop();
  await start({ ...cfg, create: false });
  let restored = await a.sync();
  assert.equal(restored.settings.folders[0].title, "Тест");
  assert(restored.messages.some((m) => m.original === seq));
  assert.equal(await (await a.file(file)).text(), "lan-data");
  console.log(
    "PASS WS, join, link/revoke, ACL, file, retry, restart, occupied port",
  );
  const code = (await a.api("recovery")).recovery;
  await new Client().api(
    "join",
    { nick: "lev", link: true, recovery: code },
    409,
  );
  const backup = dir + "/backup",
    copy = dir + "/restored";
  assert.deepEqual((await run({ dir, to: backup })).ok, true);
  assert.equal((await run({ restore: backup, to: copy })).ok, true);
  appendFileSync(backup + "/files/" + file, "changed");
  assert((await run({ restore: backup, to: dir + "/bad" })).error);
  await stop();
  await start({ ...cfg, dir: copy, create: false });
  assert((await owner.sync()).messages.some((m) => m.seq === seq));
  assert.equal(await (await owner.file(file)).text(), "lan-data");
  const recovered = new Client();
  await recovered.api(
    "join",
    { nick: "lev", link: true, recovery: "wrong" },
    403,
  );
  await recovered.api("join", { nick: "lev", link: true }, 409);
  let request = await recovered.api("join", {
    nick: "lev",
    link: true,
    recovery: code,
  });
  assert((await recovered.api("claim", { key: request.key })).waiting);
  await owner.api("approve", {
    id: (await owner.sync()).tickets.find((q) => q.code === request.code).id,
  });
  await recovered.api("claim", { key: request.key });
  assert.equal((await recovered.sync()).me, a.uid);
  assert((await recovered.sync()).messages.some((m) => m.original === seq));
  await recovered.api("logout");
  await new Client().api(
    "join",
    { nick: "lev", link: true, recovery: code },
    403,
  );
  console.log(
    "PASS backup, restore, one-time recovery with approval & corrupt file rejection",
  );
  let clients = [owner];
  for (let i = 1; i < 10; i++)
    clients.push(await new Client().join("Участник " + i, "peer" + i));
  let cursor = (await owner.sync()).cursor;
  for (let x of clients) await x.connect();
  await pause(100);
  let arrivals = [],
    times = new Map(),
    startTime = performance.now();
  let running = false,
    dirty = false;
  const read = async () => {
    running = true;
    do {
      dirty = false;
      let result = await clients[1].sync(cursor);
      cursor = result.cursor;
      for (let msg of result.messages)
        arrivals.push(performance.now() - times.get(msg.cid));
    } while (dirty);
    running = false;
  };
  // Presence updates while peers disconnect can trigger one last sync.
  // Drain any read before stopping the fixture or its connection resets.
  let activeRead = Promise.resolve(),
    readError;
  const incoming = () => {
    if (running) {
      dirty = true;
      return;
    }
    activeRead = read().catch((error) => {
      readError = error;
    });
  };
  clients[1].ws.on("message", incoming);
  let initial = cursor;
  await Promise.all(
    clients.map(async (x, i) => {
      for (let n = 0; n < 20; n++) {
        const cid = crypto.randomUUID();
        times.set(cid, performance.now());
        await x.send("Пакет " + i + " · " + n, "general", { cid });
      }
    }),
  );
  for (let n = 0; n < 200 && arrivals.length < 200; n++) await pause(20);
  clients[1].ws.off("message", incoming);
  await activeRead;
  if (readError) throw readError;
  let elapsed = performance.now() - startTime;
  assert.equal(arrivals.length, 200);
  let lists = await Promise.all(
    clients.map(async (x) =>
      (await x.sync(initial)).messages.map((m) => m.seq),
    ),
  );
  assert.equal(new Set(lists[0]).size, 200);
  for (let l of lists)
    assert.deepEqual(
      l,
      lists[0].slice().sort((a, b) => a - b),
    );
  arrivals.sort((a, b) => a - b);
  console.log(
    "PASS 10 × 20, ms",
    Math.round(elapsed),
    "delivery p50/p95/max",
    ...[99, 189, 199].map((i) => Math.round(arrivals[i])),
  );
  for (let x of clients) x.ws.close();
} finally {
  await clean();
}
