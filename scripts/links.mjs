import assert from "node:assert/strict";
import { owner, start, cfg, stop, clean, Client } from "./fixture.mjs";

try {
  await start();
  const a = await new Client().join("Варя", "varia");
  const b = await new Client().join("Марк", "mark");
  const outside = await new Client().join("Илья", "ilya");
  const group = (await a.api("chat", { ids: [b.uid], title: "Фото" })).id;
  const direct = (await b.api("chat", { ids: [a.uid] })).id;
  const root = await a.send("Привезите фотовспышку", group);
  const reply = await b.send("В 19:30 у метро", group, { thread: root.seq });
  const dm = await b.send("Встречаемся на мосту", direct);
  const note = await b.send("Личное", b.uid);
  const state = await b.sync();
  assert.equal(state.messageLinkAPI, 1);
  const snapshot = (s) =>
    s.rooms.map((r) => [
      r.id,
      r.seen,
      r.unread,
      r.unreadMain,
      r.mentions,
      r.discussions,
    ]);
  const locate = (user, seq, status = 200, extra = {}) =>
    user.api("locate", { seq, ...extra }, status);
  for (const seq of [null, false, undefined, "2", [2], -2, 1.5, 0, {}, 2 ** 53])
    await locate(b, seq, 400);
  for (const [who, room, seq, thread] of [
    [a, group, root.seq, 0],
    [b, group, root.seq, 0],
    [a, group, reply.seq, root.seq],
    [a, direct, dm.seq, 0],
  ]) {
    assert.deepEqual(await locate(who, seq), { same: true, room, seq, thread });
  }
  assert.deepEqual(snapshot(await b.sync()), snapshot(state));
  const denied = await locate(outside, dm.seq, 404);
  assert.deepEqual(denied, await locate(a, 606060, 404));
  assert.deepEqual(denied, await locate(owner, root.seq, 404));
  assert.deepEqual(
    denied,
    await locate(outside, reply.seq, 404, { room: "general", uid: b.uid }),
  );
  assert.deepEqual(denied, await locate(b, note.seq, 404));
  assert.deepEqual(denied, await locate(owner, note.seq, 404));
  const guest = new Client();
  await locate(guest, dm.seq, 401);
  console.log(
    "PASS message links resolve only inside the caller's chats, no text or read receipt, private notes and inaccessible ids indistinguishable",
  );
  const linked = await new Client().join("", "mark", true, b);
  await locate(linked, dm.seq);
  await b.api("revoke", { id: linked.device });
  await locate(linked, dm.seq, 401);
  await stop();
  await start({ ...cfg, create: false });
  assert.equal((await locate(b, dm.seq)).room, direct);
  await a.api("delete", { room: group, seq: root.seq });
  await locate(b, root.seq, 410);
  assert.deepEqual(denied, await locate(outside, root.seq, 404));
  assert.equal((await locate(a, reply.seq)).thread, root.seq);
  await a.api("member", { room: group, id: b.uid, role: "remove" });
  assert.deepEqual(denied, await locate(b, reply.seq, 404));
  assert.deepEqual(denied, await locate(b, root.seq, 404));
  await b.api("around", { room: group, seq: reply.seq }, 403);
  console.log(
    "PASS revoked session, restart and removal, parent deletion keeps a live discussion reachable",
  );
} finally {
  await clean();
}
