import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import {
  cfg,
  Client,
  clean,
  owner,
  run,
  start,
  stop,
  dir,
} from "./fixture.mjs";

const after = (seconds) => Math.floor(Date.now() / 1000) + seconds;
const request = (text, fields = {}) => ({
  mode: "create",
  cid: crypto.randomUUID(),
  sendAt: after(3600),
  text,
  ...fields,
});
async function until(f) {
  for (let i = 0; i < 130; i++) {
    const value = await f();
    if (value) return value;
    await wait(60);
  }
  assert.fail("Scheduled state not reached");
}
try {
  await start();
  const me = await new Client().join("Лия", "lia");
  const mirror = await new Client().join("", "lia", true, me);
  const other = await new Client().join("Игорь", "igor");
  const { id: room } = await owner.api("chat", {
    title: "Поездка",
    ids: [me.uid],
  });
  const api = (client, details, status = 200) =>
    client.api("schedule", { room, ...details }, status);
  const list = async (client) => (await api(client, { mode: "list" })).items;
  const header = async (client) =>
    (await client.sync()).rooms.find((r) => r.id === room)?.scheduled;
  const own = (d, status) => api(me, d, status);
  const all = async (needle) =>
    (await owner.sync()).messages.filter((m) => m.text === needle);
  const now = await me.sync();
  assert.equal(now.scheduleAPI, 1);
  assert(Math.abs(now.serverNow - after(0)) < 3);
  for (const fields of [
    { text: " " },
    { text: 4 },
    { text: "🌿".repeat(12001) },
    { sendAt: after(-2) },
    { sendAt: after(370 * 86400) },
    { sendAt: after(10) + 0.4 },
    { silent: 1 },
    { cid: "q" },
    { file: "test" },
    { sticker: "wtf-1" },
    { options: [] },
    { detach: true },
  ])
    await own(request("Проверка", fields), 400);
  await own(request("Личное", { room: me.uid }), 400);
  await api(other, { mode: "list" }, 403);
  const root = await owner.send("Утром у старой пристани", room);
  const q = request("Утренние новости", {
    thread: root.seq,
    reply: root.seq,
    quoteText: "старой пристани",
    silent: true,
  });
  const before = await own(q);
  assert.equal(before.state, "waiting");
  assert.equal((await own(q)).same, true);
  await own({ ...q, text: "Не повтор" }, 409);
  assert.deepEqual(await list(owner), []);
  assert.equal(await header(owner), undefined);
  assert.equal((await header(mirror)).count, 1);
  assert.equal((await header(me)).next, q.sendAt);
  assert.equal((await list(mirror))[0].quote, q.quoteText);
  assert.equal((await all(q.text)).length, 0);
  assert(!JSON.stringify(await owner.sync()).includes(q.text));
  const version = (await header(mirror)).version;
  const change = {
    mode: "edit",
    cid: q.cid,
    version: before.version,
    text: "К семи @vera",
    sendAt: after(900),
    silent: true,
  };
  const edited = await api(mirror, change);
  assert.notEqual(edited.version, before.version);
  assert.notEqual((await header(me)).version, version);
  assert((await own(change)).same);
  await own({ mode: "cancel", cid: q.cid, version: before.version }, 409);
  await api(
    owner,
    { mode: "cancel", cid: q.cid, version: edited.version },
    404,
  );
  const fire = { mode: "sendNow", cid: q.cid, version: edited.version };
  const [one, two] = await Promise.all([own(fire), api(mirror, fire)]);
  assert.equal(one.seq, two.seq);
  assert(one.seq > root.seq);
  const post = (await all(change.text))[0];
  assert.equal(post.thread, root.seq);
  assert.equal(post.quote, q.quoteText);
  assert(post.silent && post.uid === me.uid);
  assert.equal((await all(change.text)).length, 1);
  assert.equal((await own(q)).state, "sent");
  assert.equal(await header(me), undefined);
  assert.equal(
    (await owner.sync()).messages.find((m) => m.seq === root.seq).comments,
    1,
  );
  console.log(
    "PASS validation, author-only queue, retry, linked edit, stale cancel, simultaneous send, thread and precise quote",
  );
  const canceled = request("Отмена");
  const handle = await own(canceled);
  const cancel = { mode: "cancel", cid: canceled.cid, version: handle.version };
  assert.equal((await own(cancel)).state, "canceled");
  assert.equal((await own(cancel)).same, true);
  assert.equal((await own(canceled)).state, "canceled");
  await own({ ...cancel, mode: "sendNow" }, 410);
  const removed = request("Не отправлять после выхода");
  await own(removed);
  await owner.api("member", { room, id: me.uid, role: "remove" });
  await own({ mode: "list" }, 403);
  await owner.api("member", { room, id: me.uid, role: "member" });
  assert.deepEqual(await list(me), []);
  assert.equal((await own(removed)).state, "canceled");
  const reply = await owner.send("Встреча в среду", room);
  const leaving = await own(request("Уточнение", { reply: reply.seq }));
  await owner.api("edit", { room, seq: reply.seq, text: "Встреча в пятницу" });
  const halted = await own({
    mode: "sendNow",
    cid: leaving.cid,
    version: leaving.version,
  });
  assert.equal(halted.state, "paused");
  assert.equal((await header(me)).paused, 1);
  await own(
    {
      mode: "edit",
      cid: leaving.cid,
      version: halted.version,
      text: "Точно?",
      sendAt: after(30),
    },
    409,
  );
  const moved = await own({
    mode: "edit",
    cid: leaving.cid,
    version: halted.version,
    text: "Какой день?",
    detach: true,
    sendAt: after(30),
  });
  assert.equal((await list(me))[0].reply, undefined);
  await own({ mode: "cancel", cid: leaving.cid, version: moved.version });
  const dead = await own(
    request("Отменить при удалении", { thread: reply.seq }),
  );
  await owner.api("delete", { room, seq: reply.seq });
  const paused = (await list(me)).find((r) => r.cid === dead.cid);
  assert.equal(paused.reason, "source");
  await own({ mode: "sendNow", cid: paused.cid, version: paused.version }, 409);
  await own({ mode: "cancel", cid: paused.cid, version: paused.version });
  console.log(
    "PASS cancellation, remove/rejoin, edited quotation, explicit detachment and deleted root",
  );
  const reservations = [];
  for (let i = 0; i < 100; i++)
    reservations.push(
      await api(other, { ...request("Пункт " + i), room: "general" }),
    );
  await api(other, { ...request("Нет места"), room: "general" }, 409);
  const occupied = await api(other, { mode: "list", room: "general" });
  assert.equal(occupied.items.length, 100);
  const first = reservations[0];
  await api(other, {
    room: "general",
    mode: "cancel",
    cid: first.cid,
    version: first.version,
  });
  await api(other, { ...request("Есть место"), room: "general" });
  assert.equal(
    (await api(owner, { mode: "list", room: "general" })).items.length,
    0,
  );
  console.log(
    "PASS per-author capacity, free a slot, general chat stays private",
  );
  const socket = await owner.connect();
  let signals = 0;
  socket.on("message", (d) => {
    if (JSON.parse(d).op === "sync") signals++;
  });
  await wait(180);
  const previously = signals;
  const scheduled = request("Когда отправитель вышел", { sendAt: after(3) });
  await own(scheduled);
  await wait(240);
  assert.equal(
    signals,
    previously,
    "private schedule should not wake a recipient",
  );
  assert.equal((await all(scheduled.text)).length, 0);
  await until(
    async () =>
      signals > previously && (await all(scheduled.text)).length === 1,
  );
  socket.close();
  const sent = (await all(scheduled.text))[0];
  assert(Date.parse(sent.time) >= scheduled.sendAt * 1000);
  assert.equal((await own(scheduled)).seq, sent.seq);
  const overdue = request("После выключения", { sendAt: after(4) });
  const batch = Array.from({ length: 22 }, (_, i) =>
    request("Группа " + i, { sendAt: overdue.sendAt }),
  );
  for (const r of [overdue, ...batch]) await own(r);
  const restored = request("Из резервной копии", { sendAt: after(3600) });
  await api(owner, restored);
  const backup = dir + "/safe",
    copy = dir + "/restored";
  assert((await run({ dir, to: backup })).ok);
  assert((await run({ restore: backup, to: copy })).ok);
  await stop();
  await wait(Math.max(0, overdue.sendAt * 1000 - Date.now() + 180));
  await start({ ...cfg, create: false });
  await until(async () => !(await header(me)));
  assert.equal((await all(overdue.text)).length, 1);
  const delivered = (await owner.sync()).messages.filter((m) =>
    m.text?.startsWith("Группа "),
  );
  assert.deepEqual(
    delivered.sort((a, b) => a.seq - b.seq).map((m) => m.text),
    batch.map((o) => o.text),
  );
  await stop();
  await start({ ...cfg, create: false });
  assert.equal((await all(overdue.text)).length, 1);
  assert.equal((await header(owner)).paused, 0);
  await stop();
  await start({ ...cfg, dir: copy, create: false });
  assert.equal((await header(owner)).paused, 1);
  const replacement = (await list(owner))[0];
  assert.equal(replacement.reason, "restored");
  const resumed = await api(owner, {
    mode: "sendNow",
    cid: replacement.cid,
    version: replacement.version,
  });
  assert.equal(resumed.state, "sent");
  assert.equal((await all(restored.text)).length, 1);
  assert.equal(await header(owner), undefined);
  assert.equal((await all(overdue.text)).length, 0);
  console.log(
    "PASS offline author, timed WebSocket delivery, catch-up in order, two reboots, paused copy and unaffected source",
  );
} finally {
  await clean();
}
