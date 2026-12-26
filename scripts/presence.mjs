import { start, clean, Client } from "./fixture.mjs";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
const sockets = [];
async function observer(client) {
  const ws = await client.connect();
  sockets.push(ws);
  const events = [];
  ws.on("message", (data) => {
    const event = JSON.parse(data);
    if (["together", "wave", "typing"].includes(event.op)) events.push(event);
  });
  return {
    events,
    emit(op, room, x) {
      ws.send(JSON.stringify({ op, room, x }));
    },
    async next(op = "together") {
      for (let i = 0; i < 70; i++) {
        const at = events.findIndex((e) => e.op === op);
        if (at >= 0) return events.splice(at, 1)[0];
        await wait(20);
      }
      throw Error("missing " + op + " on " + client.uid.slice(-5));
    },
    reset() {
      events.length = 0;
    },
  };
}
try {
  await start();
  const first = await new Client().join("Алиса", "alice");
  const other = await new Client().join("", "alice", true, first);
  const second = await new Client().join("Антон", "anton");
  const { id: room } = await first.api("chat", { ids: [second.uid] });
  const set = (client, key, value) => client.api("prefs", { key, value });
  await set(first, "together", true);
  await set(second, "together", true);
  const a = await observer(first),
    b = await observer(second),
    another = await observer(other);
  a.emit("open", room);
  assert.equal((await a.next()).value, false);
  b.emit("open", room);
  assert.equal((await b.next()).value, true);
  another.emit("open", room);
  assert.equal((await another.next()).value, true);
  assert.equal((await b.next()).value, true);
  a.emit("open", "");
  assert.equal(
    (await b.next()).value,
    true,
    "one hidden tab cancelled presence on the other device",
  );
  another.emit("open", "");
  assert.equal((await b.next()).value, false);
  a.emit("open", room);
  assert.equal((await b.next()).value, true);
  await set(other, "together", false);
  assert.equal(
    (await b.next()).value,
    false,
    "turning the option off must end both indicators",
  );
  await wait(65);
  a.emit("wave", room, 0.72);
  await wait(160);
  assert(!b.events.some((e) => e.op === "wave"));
  await set(other, "together", true);
  assert.equal((await b.next()).value, true);
  a.emit("wave", room, 0.39);
  assert.equal((await b.next("wave")).x, 0.39);
  await set(other, "typing", false);
  await wait(65);
  a.emit("typing", room);
  await wait(160);
  assert(
    !b.events.some((e) => e.op === "typing"),
    "typing disabled on a linked device",
  );
  await set(first, "typing", true);
  a.emit("typing", room);
  assert.equal((await b.next("typing")).uid, first.uid);
  another.reset();
  another.emit("open", room);
  assert.equal((await another.next()).value, true);
  b.emit("open", "");
  assert.equal(
    (await another.next()).value,
    false,
    "two windows of one profile are one person",
  );
  console.log(
    "PASS two linked windows, last-presence tracking, immediate waves and typing preference changes",
  );
  const group = (
    await first.api("chat", { ids: [second.uid], title: "Заявки" })
  ).id;
  const version = (await second.sync()).rooms.find(
    (r) => r.id === group,
  ).rosterVersion;
  // Keep the old sockets alive. There is deliberately no sync/open after
  // readmission, as on a suspended page with an obsolete subscription.
  for (const peer of [a, another, b]) peer.emit("open", group);
  const expectTyping = async (firstActive, linkedActive) => {
    await wait(85);
    for (const peer of [a, another, b]) peer.reset();
    a.emit("typing", group);
    b.emit("typing", group);
    const peers = [a, another, b];
    for (const [i, active] of [
      firstActive,
      linkedActive,
      firstActive,
    ].entries()) {
      if (active) assert.equal((await peers[i].next("typing")).room, group);
    }
    await wait(105);
    for (const peer of peers)
      assert(!peer.events.some((e) => e.op === "typing"));
  };
  await expectTyping(true, true);
  await second.api("leaveGroup", { room: group, rosterVersion: version });
  await expectTyping(false, false);
  await first.api("member", { room: group, id: second.uid, role: "member" });
  await expectTyping(false, false);
  b.emit("open", group);
  await expectTyping(true, true);
  await first.api("member", { room: group, id: second.uid, role: "remove" });
  await first.api("member", { room: group, id: second.uid, role: "member" });
  await expectTyping(false, false);
  b.emit("open", group);
  await expectTyping(true, true);
  // This time the user with two active clients leaves.
  const rosterVersion = (await first.sync()).rooms.find(
    (r) => r.id === group,
  ).rosterVersion;
  await first.api("leaveGroup", {
    room: group,
    rosterVersion,
    successor: second.uid,
  });
  await second.api("member", { room: group, id: first.uid, role: "member" });
  await expectTyping(false, false);
  a.emit("open", group);
  await expectTyping(true, false);
  console.log(
    "PASS linked typing subscriptions reset on departure and removal, only reopened sockets receive events",
  );
} finally {
  for (const s of sockets) s.close();
  await clean();
}
