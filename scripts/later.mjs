import assert from "node:assert/strict";
import { start, stop, clean, owner, Client, cfg } from "./fixture.mjs";
import { setTimeout as wait } from "node:timers/promises";
const roomOf = async (u, id, cursor = 0) =>
  (await u.sync(cursor)).rooms.find((r) => r.id === id);
const mark = (u, room, seq, version = "", status = 200) =>
  u.api("later", { room, seq, version }, status);
const sockets = [];
async function watch(user) {
  const socket = await user.connect();
  sockets.push(socket);
  const operations = [];
  socket.on("message", (data) => operations.push(JSON.parse(data).op));
  return operations;
}
try {
  await start();
  const a = await new Client().join("Дима", "dima");
  const linked = await new Client().join("", "dima", true, a);
  const other = await new Client().join("Лена", "lena");
  const group = (await owner.api("chat", { ids: [a.uid], title: "Мосты" })).id;
  const dm = (await a.api("chat", { ids: [other.uid] })).id;
  const note = await owner.send("Увидимся на набережной?", group);
  const answer = await a.send("Конечно. В 19:30", group, { thread: note.seq });
  const last = await owner.send("До вечера!", group);
  const secret = await other.send("Смена планов", dm);
  const state = await a.sync();
  assert.equal(state.laterAPI, 1);
  const before = state.rooms.find((r) => r.id === group);
  assert.equal(before.later, undefined);
  assert.equal(before.laterVersion, undefined);
  assert.equal(before.unread, 2);
  await mark(other, group, note.seq, "", 403);
  await mark(a, group, secret.seq, "", 404);
  await mark(a, a.uid, answer.seq, "", 400);
  for (const seq of [undefined, null, -1, true, 1.3, "1", {}, [], 2 ** 53])
    await mark(a, group, seq, "", 400);
  for (const version of [null, 0, false, {}, []])
    await mark(a, group, note.seq, version, 400);
  await a.api("later", { room: group, seq: 0 }, 400);
  const peers = await watch(owner),
    mine = await watch(linked);
  // Wait for both handshakes to finish before recording private activity.
  await wait(120);
  peers.length = mine.length = 0;
  const first = await mark(a, group, note.seq);
  assert.match(first.version, /^[0-9a-f]{24}$/);
  for (let i = 0; i < 60 && !mine.length; i++) await wait(10);
  assert.deepEqual(mine, ["sync"]);
  const marked = await roomOf(linked, group, state.cursor);
  assert.deepEqual(marked.later, {
    seq: note.seq,
    uid: owner.uid,
    thread: 0,
    preview: "Увидимся на набережной?",
  });
  assert.equal(first.version, marked.laterVersion);
  for (const k of [
    "unread",
    "mentions",
    "seen",
    "got",
    "firstUnread",
    "lastUnread",
    "discussions",
    "people",
    "archive",
  ])
    assert.deepEqual(marked[k], before[k], k);
  assert(!JSON.stringify(await owner.sync()).includes(first.version));
  assert.equal((await roomOf(owner, group)).later, undefined);
  assert.equal((await mark(a, group, note.seq)).same, true);
  await mark(linked, group, answer.seq, "", 409);
  await wait(50);
  assert.deepEqual(peers, []);
  assert.deepEqual(mine, ["sync"]);
  for (const ws of sockets) ws.close();
  console.log(
    "PASS personal return point without changes to receipts, counters, observer traffic or other members",
  );
  const changed = await mark(linked, group, answer.seq, first.version);
  await mark(a, group, 0, first.version, 409);
  assert.equal((await roomOf(a, group)).later.thread, note.seq);
  await a.api("ack", { room: group, seq: last.seq, read: true });
  await a.api("archive", { room: group, value: true });
  const r = await roomOf(linked, group);
  assert.equal(r.unread, 0);
  assert(r.archive);
  assert.equal(r.later.seq, answer.seq);
  await owner.api("delete", { room: group, seq: note.seq });
  assert.equal((await roomOf(linked, group)).later.seq, answer.seq);
  await mark(a, group, note.seq, changed.version, 410);
  await a.api("delete", { room: group, seq: answer.seq });
  const erased = await roomOf(a, group);
  assert.equal(erased.later, undefined);
  assert.notEqual(erased.laterVersion, changed.version);
  await mark(linked, group, last.seq, changed.version, 409);
  await mark(linked, group, last.seq, erased.laterVersion);
  const privateMark = await mark(a, dm, secret.seq);
  const long = "🌀".repeat(100);
  await other.api("edit", { room: dm, seq: secret.seq, text: long });
  await stop();
  await start({ ...cfg, create: false });
  const restored = await roomOf(linked, dm);
  assert.equal(restored.laterVersion, privateMark.version);
  assert.equal(restored.later.preview, "🌀".repeat(80));
  assert.equal((await roomOf(a, group)).later.seq, last.seq);
  console.log(
    "PASS comment marker through root deletion, archive and reads, erase on comment deletion, fresh bounded preview and restart",
  );
  const clear = await mark(a, dm, 0, restored.laterVersion);
  assert((await mark(linked, dm, 0, restored.laterVersion)).same);
  const second = await a.send("Скоро буду", dm);
  const results = await Promise.allSettled([
    mark(a, dm, second.seq, clear.version),
    mark(linked, dm, secret.seq, clear.version),
  ]);
  assert.equal(results.filter((i) => i.status === "fulfilled").length, 1);
  assert.equal(
    results.filter((i) => i.status === "rejected" && i.reason.actual === 409)
      .length,
    1,
  );
  const selected = await roomOf(a, dm);
  const removed = await mark(a, dm, 0, selected.laterVersion);
  await mark(linked, dm, second.seq, clear.version, 409);
  assert.equal((await roomOf(a, dm)).laterVersion, removed.version);
  await owner.api("member", { room: group, id: a.uid, role: "remove" });
  assert.equal(await roomOf(a, group), undefined);
  await mark(a, group, 0, "", 403);
  await owner.api("member", { room: group, id: a.uid, role: "member" });
  assert.equal((await roomOf(linked, group)).laterVersion, undefined);
  assert.equal((await roomOf(linked, group)).later, undefined);
  console.log(
    "PASS one winner across concurrent edits, stale retry cannot resurrect a mark, revocation and rejoin",
  );
} finally {
  for (const ws of sockets) ws.close();
  await clean();
}
