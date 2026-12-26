import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { start, stop, owner, clean, cfg, dir, Client } from "./fixture.mjs";

try {
  await start();
  const a = await new Client().join("Лиза", "ellie");
  const linked = await new Client().join("", "ellie", true, a);
  const other = await new Client().join("Николай", "kolya");
  const room = a.uid;
  const saved = (state) => state.rooms.find((r) => r.id === state.me);
  const stats = async (client = linked, cursor = 0) =>
    saved(await client.sync(cursor)).savedCounts;
  assert.deepEqual(await stats(), { total: 0, byName: {} });
  const names = ["Мысли", "Поездки", "Черновики", "constructor", "__proto__"];
  await a.api("prefs", { key: "collections", value: names });
  const first = (await owner.send("Билеты на пятницу")).seq;
  const old = (
    await a.api("save", {
      cid: crypto.randomUUID(),
      room,
      seq: first,
      collection: names[1],
    })
  ).seq;
  await a.api("pin", { room, seq: old, value: true });
  for (let i = 0; i < 92; i++)
    await a.send("Собственная запись " + i, room, {
      collection: i % 2 ? names[0] : "",
    });
  const now = await linked.sync();
  const current = saved(now);
  assert.deepEqual(current.savedCounts, {
    total: 93,
    byName: Object.fromEntries(names.map((k, i) => [k, [46, 1, 0, 0, 0][i]])),
  });
  assert.equal(now.messages.filter((x) => x.room === room).length, 60);
  assert.equal(current.messagePin.seq, old);
  assert(!now.messages.some((x) => x.seq === old));
  const hits = await linked.api("search", {
    room,
    filter: "pinned",
    collection: "Поездки",
  });
  assert.deepEqual(
    hits.messages.map((m) => m.seq),
    [old],
  );
  assert(!JSON.stringify(await other.sync()).includes("Поездки"));
  assert.deepEqual(await stats(other), { total: 0, byName: {} });
  await other.api("search", { room, filter: "pinned" }, 403);
  await a.api("collection", { room, seq: old, collection: "Мысли" });
  const moved = await stats(linked, now.cursor);
  assert.equal(moved.byName["Поездки"], 0);
  assert.equal(moved.byName["Мысли"], 47);
  assert.equal(moved.total, 93);
  await linked.api("delete", { room, seq: old });
  const removed = await stats(a, now.cursor);
  assert.equal(removed.total, 92);
  assert.equal(removed.byName["Мысли"], 46);
  assert(!saved(await a.sync()).messagePin);
  await a.send("Отдельно", room, { collection: "__proto__" });
  assert.equal((await stats()).byName["__proto__"], 1);
  console.log(
    "PASS saved count full and delta, private pin, zero, linked move, removal, reserved names and guest isolation",
  );

  await stop();
  assert.match(room, /^[0-9a-z-]+$/i);
  execFileSync("sqlite3", [
    dir + "/space.db",
    "WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k+1 FROM n WHERE k<64000)" +
      " INSERT INTO messages(room,uid,cid,rev,body) SELECT '" +
      room +
      "','" +
      room +
      "','saved-load-'||k,1," +
      " json_object('time','2026-01-01T00:00:00Z','text','Фрагмент '||k,'collection','Поездки') FROM n;",
  ]);
  await start({ ...cfg, create: false });
  const full = await a.sync();
  assert.equal(saved(full).savedCounts.byName["Поездки"], 64000);
  assert.equal(saved(full).savedCounts.total, 64093);
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    assert.equal((await stats(a, full.cursor)).total, 64093);
    samples.push(performance.now() - t);
  }
  await a.send("В другом чате");
  assert.equal((await stats(a, full.cursor)).total, 64093);
  await linked.send("Ещё запись", room, { collection: "Поездки" });
  assert.equal((await stats(a, full.cursor)).byName["Поездки"], 64001);
  console.log(
    "PASS 64,093 saved items, restart, independent chats, incremental update. Median idle sync",
    samples.sort((a, b) => a - b)[4].toFixed(2),
    "ms",
  );
} finally {
  await clean();
}
