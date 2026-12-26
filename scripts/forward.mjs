import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { renameSync, readdirSync, readFileSync } from "node:fs";
import {
  start,
  owner,
  Client,
  stop,
  clean,
  cfg,
  run,
  dir,
} from "./fixture.mjs";
const room = async (u, id) => (await u.sync()).rooms.find((r) => r.id === id);
const find = async (u, seq) =>
  (await u.sync()).messages.find((m) => m.seq === seq);
const preview = (u, ids, status = 200) =>
  u.api("forwardPreview", { ids }, status);
const prepare = async (u, ids, dest) => ({
  ids,
  cid: crypto.randomUUID(),
  stamp: (await preview(u, ids)).stamp,
  ...dest,
});
const copy = (u, data, code = 200) => u.api("forward", data, code);
const disk = () => readdirSync(dir + "/files").sort();
try {
  await start();
  const a = await new Client().join("Федя", "fedya");
  const b = await new Client().join("Лиза", "liza");
  const c = await new Client().join("Гриша", "grisha");
  const d = await new Client().join("Тимур", "timur");
  const linked = await new Client().join("", "fedya", true, a);
  assert.equal((await a.sync()).forwardAPI, 1);
  const source = (await b.api("chat", { ids: [a.uid], title: "Первый чат" }))
    .id;
  const dest = (
    await a.api("chat", { ids: [owner.uid, c.uid], title: "Другой чат" })
  ).id;
  const toGroup = async () => ({
    room: dest,
    rosterVersion: (await room(a, dest)).rosterVersion,
  });
  const extra = (await a.send("Из другой комнаты")).seq;
  const privateText = "Закрытая часть";
  const root = (await b.send(privateText, source)).seq;
  const f = await b.upload(source, "План.txt", "Контроль");
  const note = (
    await b.send("Обсудим с @grisha?", source, {
      reply: root,
      thread: root,
      quoteText: privateText,
      file: f,
    })
  ).seq;
  await a.api("react", { room: source, seq: note, emoji: "🔥" });
  const second = (await b.send("В понедельник", source)).seq;
  const ids = [second, note];
  for (const list of [
    null,
    [],
    [null],
    [false],
    [root + 0.3],
    [0],
    [root, root],
    [root, extra],
    Array(21).fill(note),
  ]) {
    await preview(a, list, 400);
  }
  await preview(c, ids, 403);
  const batch = await prepare(a, ids, await toGroup());
  await copy(c, batch, 403);
  await copy(d, batch, 403);
  await copy(a, { ...batch, to: b.uid }, 400);
  await copy(a, { ...batch, room: a.uid }, 403);
  await copy(
    a,
    {
      ...batch,
      room: source,
      rosterVersion: (await room(a, source)).rosterVersion,
    },
    400,
  );
  await copy(a, { ...batch, hideAuthor: "false" }, 400);
  await copy(a, { ...batch, comment: "✈".repeat(1001) }, 400);
  await copy(a, { ...batch, cid: "unknown" }, 400);
  await copy(a, { ...batch, stamp: "old" }, 409);
  assert.equal((await c.file(f)).status, 403);
  const view = await preview(a, ids);
  assert.equal(view.items[0].text, "Обсудим с @grisha?");
  assert.equal(view.items[0].forwardAuthor, b.uid);
  for (const v of [source, privateText, "🔥"])
    assert(!JSON.stringify(view).includes(v));
  for (const k of [
    "source",
    "room",
    "author",
    "reply",
    "quote",
    "thread",
    "pin",
    "cid",
    "mentions",
    "original",
    "reactions",
  ])
    assert(!(k in view.items[0]));
  console.log(
    "PASS authenticated preview, strict message list, no original chat, thread, reactions or quote",
  );
  await a.api("member", { room: dest, role: "member", id: d.uid });
  await copy(a, batch, 409);
  await a.api("member", { room: dest, role: "remove", id: d.uid });
  await copy(a, batch, 409);
  Object.assign(batch, await toGroup(), {
    silent: true,
    comment: "Проверьте @grisha",
  });
  const cursor = (await c.sync()).cursor;
  const replies = await Promise.all(
    [a, linked, a, linked].map((u) => copy(u, batch)),
  );
  const first = replies[0].seq;
  assert(replies.every((r) => r.seq === first && r.room === dest));
  const changed = (await c.sync(cursor)).messages.filter(
    (m) => m.room === dest,
  );
  assert.equal(changed.length, 3);
  const [forwarded, next, comment] = changed;
  assert.equal(forwarded.seq, first);
  assert.equal(forwarded.uid, a.uid);
  assert.equal(forwarded.forwardAuthor, b.uid);
  assert.equal(forwarded.frozen, true);
  assert.equal(forwarded.forwarded, true);
  assert.notEqual(forwarded.file, f);
  assert.equal(await (await c.file(forwarded.file)).text(), "Контроль");
  assert.equal((await c.file(f)).status, 403);
  assert.equal((await b.file(forwarded.file)).status, 403);
  assert.equal(forwarded.mentions, undefined);
  assert.equal(next.text, "В понедельник");
  assert.equal(comment.forwarded, undefined);
  assert.deepEqual(comment.mentions, [c.uid]);
  assert(changed.every((m) => m.silent));
  assert(!JSON.stringify(changed).includes(source));
  assert(!JSON.stringify(changed).includes(privateText));
  await a.api("edit", { room: dest, seq: first, text: "Подмена" }, 409);
  await copy(a, { ...batch, comment: "Иное" }, 409);
  await c.api("react", { room: dest, seq: first, emoji: "🔥" });
  await c.send("К пятнице", dest, { thread: first });
  await b.api("delete", { room: source, seq: note });
  assert.equal((await copy(a, batch)).seq, first);
  await copy(a, { ...batch, cid: crypto.randomUUID() }, 410);
  assert.equal(await (await c.file(forwarded.file)).text(), "Контроль");
  console.log(
    "PASS atomic ordered copy with comment, no accidental tags, stale group, linked retries, ACL and original deletion",
  );
  const check = await prepare(a, [second], { to: d.uid });
  await b.api("edit", { room: source, seq: second, text: "Во вторник" });
  const before = (await d.sync()).rooms.length;
  await copy(a, check, 409);
  assert.equal(
    (await d.sync()).rooms.length,
    before,
    "failed forward created an empty chat",
  );
  const anonymous = await prepare(a, [second], { to: d.uid, hideAuthor: true });
  const sent = await copy(a, anonymous);
  assert.equal((await copy(a, anonymous)).room, sent.room);
  const anon = await find(d, sent.seq);
  assert.equal(anon.text, "Во вторник");
  assert.equal(anon.forwardAuthor, undefined);
  assert(!JSON.stringify(anon).includes(b.uid));
  const saved = (
    await d.api("save", {
      seq: sent.seq,
      cid: crypto.randomUUID(),
      room: d.uid,
    })
  ).seq;
  const more = await prepare(d, [saved], { to: c.uid });
  const repeat = await copy(d, more);
  assert.equal((await find(c, repeat.seq)).forwardAuthor, undefined);
  const unidentified = await prepare(a, [extra], {
    to: d.uid,
    hideAuthor: true,
  });
  await a.api("delete", { room: "general", seq: extra });
  await copy(a, unidentified, 410);
  console.log(
    "PASS stale text, no empty direct, author choice survives saving and re-forwarding",
  );
  const poll = (
    await b.send("Какой день?", source, {
      options: ["Вторник", "Среда"],
      anonymous: false,
    })
  ).seq;
  const tasks = (await b.send("Что сделать", source, { tasks: ["Забрать"] }))
    .seq;
  const pollBefore = await prepare(a, [poll], await toGroup());
  await a.api("vote", { room: source, seq: poll, indices: [0] });
  await copy(a, pollBefore, 409);
  await b.api("task", { room: source, seq: tasks, index: 0, action: "take" });
  const snap = await copy(
    a,
    await prepare(a, [poll, tasks], { ...(await toGroup()), hideAuthor: true }),
  );
  const result = await find(c, snap.seq);
  assert.equal(result.frozen, true);
  assert.equal(result.closed, true);
  assert.equal(result.anonymous, true);
  assert.deepEqual(result.myVotes, []);
  assert.equal(result.voters, undefined);
  assert.deepEqual(result.counts, [1, 0]);
  assert.equal(result.totalVoters, 1);
  const list = await find(c, snap.seq + 1);
  assert.equal(list.tasks[0].assignee, "");
  assert.equal(list.tasks[0].title, "Забрать");
  assert(!JSON.stringify([result, list]).includes(b.uid));
  await c.api("vote", { room: dest, seq: snap.seq, index: 0 }, 409);
  await c.api(
    "task",
    { room: dest, seq: list.seq, index: 0, action: "take" },
    409,
  );
  console.log(
    "PASS polls and lists arrive as read-only snapshots without voters, own choices or assignees",
  );
  const set = {
    background: "grove",
    bubbles: "tint",
    corners: 16,
    time: true,
    density: "normal",
    pattern: "waves",
    intensity: 14,
    ink: "#83b9a5",
    shape: "tail",
    font: "round",
    motionFX: { kind: "aurora", amount: 4, speed: 2, interact: true },
  };
  const imagePath = dir + "/Фото.heic";
  execFileSync("sips", [
    "-s",
    "format",
    "heic",
    process.env.SAMPLE,
    "--out",
    imagePath,
  ]);
  const imageData = readFileSync(imagePath);
  const pictureID = await b.upload(source, "Фото.heic", imageData);
  const media = [
    (await b.send("", source, { file: pictureID })).seq,
    (await b.send("", source, { sticker: "law-1" })).seq,
    (await b.send("", source, { design: set })).seq,
    (await b.send("Обещали осадки", source, { rain: true })).seq,
  ];
  const content = await copy(a, await prepare(a, media, await toGroup()));
  const copies = await Promise.all(
    media.map((_, i) => find(c, content.seq + i)),
  );
  assert.equal(copies[1].sticker, "law-1");
  assert.deepEqual(copies[2].design, set);
  assert.equal(copies[3].rain, true);
  const copyID = copies[0].file;
  assert.notEqual(copyID, pictureID);
  assert(
    imageData.equals(Buffer.from(await (await c.file(copyID)).arrayBuffer())),
  );
  const thumb = await c.file(copyID + "?preview");
  assert.equal(thumb.headers.get("content-type"), "image/jpeg");
  assert((await thumb.arrayBuffer()).byteLength > 0);
  assert.equal((await c.file(pictureID + "?preview")).status, 403);
  console.log(
    "PASS HEIC copy and JPEG preview, independent file access, sticker, rain and animated design",
  );

  const file1 = await b.upload(source, "Карта.txt", "Приехали");
  const file2 = await b.upload(source, "Путь.txt", "Поехали");
  const one = (await b.send("", source, { file: file1 })).seq,
    two = (await b.send("", source, { file: file2 })).seq;
  const pending = await prepare(a, [one, two], await toGroup());
  const path = dir + "/files/" + file2;
  renameSync(path, path + ".absent");
  const filesBefore = disk();
  try {
    await copy(a, pending, 410);
    assert.deepEqual(disk(), filesBefore);
    assert(!(await c.sync()).messages.some((m) => m.cid === pending.cid));
  } finally {
    renameSync(path + ".absent", path);
  }
  const savedFile = await a.api("save", {
    room: a.uid,
    cid: crypto.randomUUID(),
    seq: one,
  });
  await b.api("member", { room: source, id: a.uid, role: "remove" });
  await copy(a, pending, 403);
  await preview(a, [savedFile.seq], 403);
  assert.equal(await (await c.file(forwarded.file)).text(), "Контроль");
  const backup = dir + "/copy";
  assert((await run({ dir, to: backup })).ok);
  await stop();
  await start({ ...cfg, create: false });
  assert.equal((await copy(a, batch)).seq, first);
  assert.equal((await c.file(f)).status, 403);
  assert.equal(await (await c.file(forwarded.file)).text(), "Контроль");
  await a.api("delete", { room: dest, seq: first });
  assert.equal((await c.file(forwarded.file)).status, 403);
  await stop();
  await start({ ...cfg, create: false, dir: backup });
  assert.equal(await (await owner.file(forwarded.file)).text(), "Контроль");
  assert.equal((await owner.file(f)).status, 403);
  console.log(
    "PASS attachment rollback, stale membership and saved access, lost-response retry after restart, copy deletion and restored backup",
  );
} finally {
  await clean();
}
