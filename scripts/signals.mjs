import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { start, clean, Client, owner } from "./fixture.mjs";

const channels = [];
async function listen(client) {
  const socket = await client.connect();
  const log = { client, socket, events: [] };
  channels.push(log);
  socket.on("message", (body) => {
    const event = JSON.parse(body.toString());
    if (event.op === "sync") assert.deepEqual(event, { op: "sync" });
    log.events.push(event.op);
  });
  return log;
}
async function waitFor(predicate, reason) {
  for (let i = 0; i < 400; i++) {
    if (predicate()) return;
    await wait(10);
  }
  assert.fail(reason);
}
async function clear() {
  await wait(115);
  for (const c of channels) c.events.length = 0;
}
function expectOnly(...allowed) {
  for (const c of channels)
    assert.equal(
      c.events.includes("sync"),
      allowed.includes(c),
      "unexpected audience at " + channels.indexOf(c),
    );
}
async function expectChanges(...selected) {
  await waitFor(
    () => selected.every((c) => c.events.includes("sync")),
    "no change signal",
  );
  await wait(90);
  expectOnly(...selected);
}
try {
  await start();
  const a = await new Client().join("Мила", "mila");
  const linked = await new Client().join("", "mila", true, a);
  const excluded = await new Client().join("Влад", "vlad");
  const extra = await new Client().join("Марк", "mark");
  const spare = await listen(extra);
  const one = await listen(a),
    two = await listen(linked),
    third = await listen(excluded),
    host = await listen(owner);
  await clear();
  const { id: room } = await owner.api("chat", { ids: [a.uid] });
  await expectChanges(host, one, two);
  await clear();
  const before = await linked.sync();
  const count = 180;
  const sent = [];
  const ping = () => one.socket.send(JSON.stringify({ op: "ping" }));
  for (let i = 0; i < count; i += 3) {
    if (i % 15 === 0) ping();
    const results = await Promise.all(
      [1, 2, 3].map((n) => owner.send("Приглашение " + (i + n), room)),
    );
    sent.push(...results.map((m) => m.seq));
  }
  await expectChanges(host, one, two);
  assert(one.events.includes("pong"));
  const total = one.events.filter((e) => e === "sync").length;
  assert(total > 0 && total < count);
  assert(channels.every((c) => c.socket.readyState === 1));
  const data = await linked.sync(before.cursor);
  const ordered = sent.sort((x, y) => x - y);
  assert.deepEqual(
    data.messages.filter((m) => m.room === room).map((m) => m.seq),
    ordered,
  );
  assert(!(await excluded.sync()).rooms.some((r) => r.id === room));
  console.log(
    "PASS",
    count,
    "direct messages,",
    total,
    "sync signals at receiver, none outside the room, concurrent pong and complete history",
  );
  await clear();
  await a.api("ack", { room, seq: ordered.at(-1), read: true });
  await expectChanges(host, one, two);
  await clear();
  await a.send("Личная запись", a.uid);
  await a.api("prefs", { key: "theme", value: 1 });
  await expectChanges(one, two);
  await clear();
  await owner.send("Когда?", room, {
    options: ["Сегодня", "Завтра"],
    expiresAt: new Date(Date.now() + 780).toISOString(),
  });
  await expectChanges(host, one, two);
  await clear();
  await expectChanges(host, one, two);
  assert(
    (await linked.sync()).messages.some((m) => m.closed && m.room === room),
  );
  await clear();
  const group = (
    await owner.api("chat", { ids: [a.uid, excluded.uid], title: "Разговор" })
  ).id;
  await expectChanges(host, one, two, third);
  await clear();
  await owner.api("member", { room: group, id: a.uid, role: "remove" });
  await expectChanges(host, one, two, third);
  assert(!(await linked.sync()).rooms.some((r) => r.id === group));
  await clear();
  await owner.send("После удаления", group);
  await expectChanges(host, third);
  await clear();
  await owner.api("member", { room: group, id: a.uid, role: "member" });
  await expectChanges(host, one, two, third);
  await clear();
  const deadline = new Date(Date.now() + 950).toISOString();
  const payload = { options: ["Сейчас", "Позже"], expiresAt: deadline };
  const [x, y] = await Promise.all([
    owner.send("Звоним?", room, payload),
    excluded.send("Встречаемся?", group, payload),
  ]);
  const cursor = (await a.sync()).cursor;
  await expectChanges(host, one, two, third);
  await clear();
  await expectChanges(host, one, two, third);
  const both = (await linked.sync(cursor)).messages.filter((m) => m.closed);
  assert.deepEqual(
    both.map((m) => m.seq).sort((a, b) => a - b),
    [x.seq, y.seq].sort((a, b) => a - b),
  );
  const single = (await excluded.sync(cursor)).messages;
  assert(single.some((m) => m.seq === y.seq && m.closed));
  assert(!single.some((m) => m.seq === x.seq));
  await clear();
  await owner.api("profile", { name: "Вера Синицына" });
  await expectChanges(host, one, two, third, spare);
  console.log(
    "PASS own preferences, saved note, ack, same-time poll expiry across two rooms, membership removal and rejoin, public profile",
  );
} finally {
  for (const c of channels) c.socket.close();
  await clean();
}
