import { start, stop, cfg, owner, Client, clean } from "./fixture.mjs";
import assert from "node:assert/strict";

const get = async (id, user) =>
  (await user.sync()).rooms.find((r) => r.id === id);
const mark = (u, room, seq, read = true, status = 200) =>
  u.api("ack", { room, seq, read }, status);
try {
  await start();
  await owner.sync();
  const a = await new Client().join("Лия", "lia");
  const mirror = await new Client().join("", "lia", true, a);
  const extra = await new Client().join("Сергей", "serg");
  assert.equal((await a.sync()).discussionAPI, 1);
  const { id: room } = await owner.api("chat", {
    title: "Поход",
    ids: [a.uid],
  });
  const { seq: first } = await owner.send("Маршрут", room);
  const { seq: second } = await owner.send("Снаряжение", room);
  const { seq: one } = await owner.send("Кто пойдёт?", room, { thread: first });
  const { seq: two } = await owner.send("Нужна палатка, @lia", room, {
    thread: second,
  });
  const { seq: three } = await owner.send("@lia, готова?", room, {
    thread: first,
  });
  const { seq: banner } = await owner.send("Встреча у станции", room);
  const roomFor = (u = a) => get(room, u);
  const shell = await roomFor();
  assert.equal(shell.unread, 6);
  assert.equal(shell.mentions, 2);
  assert.equal(shell.unreadMain, 3);
  assert.equal(shell.firstUnread, first);
  assert.equal(shell.lastUnread, banner);
  assert.equal(shell.mentionsMain, 0);
  assert.equal(shell.firstMention, undefined);
  assert.equal(shell.discussions[first].first, one);
  assert.equal(shell.discussions[first].mention, three);
  assert.equal(shell.discussions[first].count, 2);
  await mark(a, room, banner);
  const before = await roomFor(mirror);
  assert.equal(before.seen, banner);
  assert.equal(before.unread, 3);
  assert.equal(before.mentions, 2);
  assert.equal(before.discussions[second].mention, two);
  assert.equal((await roomFor(owner)).discussions[first]?.others || 0, 0);
  await mark(mirror, room, three, false);
  assert.equal((await roomFor()).unread, 3);
  await mark(mirror, room, one);
  const firstState = await roomFor();
  assert.equal(firstState.unread, 2);
  assert.equal(firstState.mentions, 2);
  assert.equal(firstState.discussions[first].seen, one);
  assert.equal(firstState.discussions[first].first, three);
  assert.equal(firstState.discussions[second].first, two);
  assert.equal((await roomFor(owner)).discussions[first].others, one);
  console.log(
    "PASS main-room reads, delivery-only receipts, two linked devices and independent thread cursors",
  );

  const { seq: later } = await owner.send("Начало в восемь", room);
  const { seq: tail } = await owner.send("Осталась одна", room, {
    thread: second,
  });
  await mark(a, room, tail);
  await mark(mirror, room, two);
  const middle = await roomFor();
  assert.equal(middle.discussions[second].seen, tail);
  assert.equal(middle.seen, banner);
  assert.equal(middle.unread, 2);
  assert.equal(middle.mentions, 1);
  await owner.api("edit", {
    room,
    seq: three,
    baseText: "@lia, готова?",
    text: "Всё готово",
  });
  const edited = await roomFor();
  assert.equal(edited.unread, 2);
  assert.equal(edited.mentions, 0);
  await owner.api("delete", { room, seq: first });
  assert.equal((await roomFor()).discussions[first].first, three);
  await owner.api("delete", { room, seq: three });
  assert.equal((await roomFor()).unread, 1);
  await mark(a, room, later);
  assert.equal((await roomFor()).unread, 0);
  await mark(extra, room, one, true, 403);
  await mark(extra, "general", one, true, 400);
  console.log(
    "PASS older linked receipt, newer main post, mention edit, deleted root and comment, room boundaries",
  );

  const muted = await owner.send("@lia, залив!", room, { thread: second });
  const earliest = await owner.send("Список вещей", room);
  const tagged = await owner.send("@lia, возьми карту", room);
  const taggedTwice = await owner.send("@lia, палатка у тебя?", room);
  for (let i = 0; i < 125; i++) await owner.send("Берег " + i, room);
  const otherRoot = await owner.send("Завтрак", room);
  const pancakes = await owner.send("Блины", room, { thread: otherRoot.seq });
  const newest = await owner.send("До встречи", room);
  await a.send("Записала", room);
  const behind = await roomFor(mirror);
  assert.equal(behind.firstUnread, earliest.seq);
  assert.equal(behind.firstMention, tagged.seq);
  assert.equal(behind.mentionsMain, 2);
  assert.equal(behind.mentions, 3);
  assert.equal(behind.unreadMain, 130);
  assert.equal(behind.lastUnread, newest.seq);
  await owner.api("delete", { seq: tagged.seq, room });
  assert.equal((await roomFor()).firstMention, taggedTwice.seq);
  await mark(mirror, room, earliest.seq);
  assert.equal((await roomFor()).firstUnread, taggedTwice.seq);
  await mark(mirror, room, taggedTwice.seq);
  assert.equal((await roomFor()).firstMention, undefined);
  assert.equal((await roomFor()).mentions, 1);
  console.log(
    "PASS first and last unread main rows, old mention, deletion, linked profile and independent thread mention",
  );
  await mark(a, room, newest.seq);
  assert(!(await a.sync()).messages.some((m) => m.seq === muted.seq));
  let pending = await roomFor();
  assert.equal(pending.unread, 2);
  assert.equal(pending.mentions, 1);
  assert.equal(pending.discussions[second].first, muted.seq);
  assert.equal(pending.discussions[otherRoot.seq].first, pancakes.seq);
  const stateBefore = await roomFor(owner);
  await stop();
  await start({ ...cfg, create: false });
  await owner.sync();
  const reboot = await roomFor(mirror);
  assert.deepEqual(reboot.discussions, pending.discussions);
  assert.equal(reboot.mentions, 1);
  assert.equal(reboot.unread, 2);
  assert.deepEqual((await roomFor(owner)).discussions, stateBefore.discussions);
  await mark(mirror, room, muted.seq);
  assert.equal((await roomFor()).unread, 1);
  await owner.api("member", { room, id: a.uid, role: "remove" });
  assert.equal(await roomFor(), undefined);
  assert.equal((await roomFor(owner)).discussions[second]?.others || 0, 0);
  await owner.api("member", { room, id: a.uid, role: "member" });
  const rejoin = await roomFor();
  assert.equal(rejoin.discussions[second].first, two);
  console.log(
    "PASS mention older than 125 main posts, independent receipts after reboot, membership cleanup and rejoin",
  );
} finally {
  await clean();
}
