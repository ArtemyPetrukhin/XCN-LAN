// Work on fresh temporary spaces with helpers from the distributed disk images.
import assert from "node:assert/strict";
import {
  cfg,
  clean,
  dir,
  node,
  owner,
  Client,
  run,
  start,
  stop,
} from "./fixture.mjs";
const previous = process.env.XCN_V14_SERVER,
  current = process.env.XCN_SERVER;
assert(
  previous && current && previous !== current,
  "set XCN_V14_SERVER and XCN_SERVER",
);
async function open(binary, folder = dir) {
  await stop();
  process.env.XCN_SERVER = binary;
  await start({ ...cfg, dir: folder, create: false });
}
try {
  process.env.XCN_SERVER = previous;
  await start();
  const original = node;
  const a = await new Client().join("Ася", "asya");
  const mirror = await new Client().join("", "asya", true, a);
  const device = a.device;
  const name = "Телефон";
  await a.api("deviceName", { id: device, name, previous: "" });
  const { id: room } = await owner.api("chat", {
    title: "Маршрут",
    ids: [a.uid],
  });
  const root = await owner.send("Сбор в полдень", room);
  const file = await a.upload(room, "План.txt", "У северных ворот");
  const entry = await a.send("Карта", room, { file, thread: root.seq });
  await owner.api("pin", { room, seq: entry.seq });
  await a.api("alerts", { room, mode: "important" });
  const before = await a.sync();
  assert.equal(before.scheduleAPI, undefined);
  assert.equal(before.calendarAPI, undefined);
  const backup = dir + "/before";
  assert((await run({ dir, to: backup })).ok);
  await open(current);
  const fresh = await a.sync();
  assert.equal(original, node);
  assert.equal(fresh.device, device);
  assert.equal(fresh.scheduleAPI, 1);
  assert.equal(fresh.calendarAPI, 1);
  const group = fresh.rooms.find((r) => r.id === room);
  assert.equal(group.alerts, "important");
  assert.equal(group.messagePin.seq, entry.seq);
  assert.equal(fresh.devices.find((d) => d.id === device).alias, name);
  const time = Date.parse(fresh.messages.find((m) => m.seq === root.seq).time);
  const midday = Math.floor(time / 1000);
  const dateRange = [midday - 43200, midday + 43200];
  const days = async (user) =>
    (await user.api("calendar", { room, dateRange })).days;
  assert.deepEqual(await days(mirror), [{ count: 2, first: root.seq }]);
  assert.equal(await (await owner.file(file)).text(), "У северных ворот");
  console.log(
    "PASS 1.4 to current, two devices, personal alias, alerts, pinned thread, file and calendar",
  );
  const schedule = (client, text, extra = {}) =>
    client.api("schedule", {
      room,
      mode: "create",
      cid: crypto.randomUUID(),
      sendAt: midday + 86400,
      text,
      ...extra,
    });
  const list = async (client) =>
    (await client.api("schedule", { room, mode: "list" })).items;
  const pending = await schedule(owner, "Собираемся!");
  const quoted = await schedule(owner, "Да", {
    reply: entry.seq,
    thread: root.seq,
    quoteText: "Карта",
  });
  const draft = await schedule(a, "Не отправлять после выхода");
  assert.equal((await list(mirror))[0].cid, draft.cid);
  assert.deepEqual(await days(a), [{ count: 2, first: root.seq }]);
  await open(previous);
  assert.equal((await a.sync()).scheduleAPI, undefined);
  await a.api("delete", { room, seq: entry.seq });
  for (const role of ["remove", "member"])
    await owner.api("member", { room, id: a.uid, role });
  await owner.send("Из старой версии", room);
  // No host row left. A backup still clears the remaining two sessions.
  await owner.api("logout");
  const oldBackup = dir + "/historical";
  assert((await run({ dir, to: oldBackup })).ok);
  if (process.env.XCN_PREVIOUS_SERVER) {
    const earlier = process.env.XCN_PREVIOUS_SERVER;
    const folder = dir + "/older";
    const archive = dir + "/older-backup";
    await open(earlier);
    assert((await run({ dir, to: archive })).ok);
    assert((await run({ restore: archive, to: folder })).ok);
    await open(earlier, folder);
    await owner.sync();
    await open(current, folder);
    const copied = (await list(owner)).find((row) => row.cid === pending.cid);
    assert.equal(copied.reason, "restored");
    assert.equal(copied.state, "paused");
    console.log(
      "PASS backup created and reopened on 1.3 also pauses the queue",
    );
  }
  await open(current);
  assert.deepEqual(await list(a), []);
  const queue = await list(owner);
  const byID = (cid) => queue.find((item) => item.cid === cid);
  assert.equal(byID(quoted.cid).state, "paused");
  assert.equal(byID(quoted.cid).reason, "source");
  assert.equal(byID(pending.cid).state, "waiting");
  assert.equal(byID(pending.cid).version, pending.version);
  assert.deepEqual(await days(owner), [{ count: 2, first: root.seq }]);
  assert.equal(
    (await mirror.sync()).devices.find((d) => d.id === device).alias,
    name,
  );
  console.log(
    "PASS rollback keeps the live queue, pauses a deleted quote and cancels a removed member's post",
  );
  const send = {
    room,
    mode: "sendNow",
    cid: pending.cid,
    version: pending.version,
  };
  const sent = await owner.api("schedule", send);
  assert.equal(sent.state, "sent");
  assert.equal((await owner.api("schedule", send)).seq, sent.seq);
  const restored = dir + "/copy";
  assert((await run({ restore: oldBackup, to: restored })).ok);
  await open(previous, restored);
  await a.api("sync", {}, 401);
  const linked = new Client();
  const { key, code } = await linked.api("join", {
    nick: "asya",
    link: true,
    assisted: true,
  });
  await owner.api("approve", { id: (await owner.sync()).tickets[0].id, code });
  await linked.api("claim", { key });
  await linked.sync();
  assert.equal(linked.uid, a.uid);
  await open(current, restored);
  await linked.sync();
  const copy = (await list(owner)).find((row) => row.cid === pending.cid);
  assert.equal(
    copy.state,
    "paused",
    "backup made and opened with the old helper must not publish the same message twice",
  );
  assert.equal(copy.reason, "restored");
  assert.notEqual(copy.version, pending.version);
  await owner.api("schedule", send, 409);
  assert.equal(
    (await owner.sync()).messages.some((m) => m.text === "Собираемся!"),
    false,
  );
  await owner.api("schedule", {
    ...send,
    mode: "cancel",
    version: copy.version,
  });
  console.log(
    "PASS 1.4 backup reopened in 1.4 before upgrade, manual confirmation required and stale send rejected",
  );
  const pristine = dir + "/pristine";
  assert((await run({ restore: backup, to: pristine })).ok);
  await open(current, pristine);
  assert.equal(node, original);
  assert.deepEqual(await list(owner), []);
  assert.equal(await (await owner.file(file)).text(), "У северных ворот");
  await a.api("sync", {}, 401);
  assert.deepEqual(await days(owner), [{ count: 2, first: root.seq }]);
  console.log(
    "PASS original 1.4 archive restored independently without client sessions",
  );
} finally {
  await clean();
}
