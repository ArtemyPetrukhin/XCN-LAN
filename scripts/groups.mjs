import assert from "node:assert/strict";
import {
  start,
  owner,
  clean,
  Client,
  stop,
  cfg,
  dir,
  run,
} from "./fixture.mjs";

const view = async (who, id) =>
  (await who.sync()).rooms.find((room) => room.id === id);
const title = "Пятничный кинозал";
const badge = {
  title,
  about: "По пятницам в 19:30\nФильм выбираем вместе",
  tone: "violet",
  symbol: "🎬",
  base: 0,
};
try {
  await start();
  const a = await new Client().join("Маша", "masha");
  const linked = await new Client().join("", "masha", true, a);
  const b = await new Client().join("Влад", "vlad");
  const other = await new Client().join("Павел", "pavel");
  const group = (
    await a.api("chat", { ids: [b.uid, owner.uid], title: "Свои" })
  ).id;
  const direct = (await a.api("chat", { ids: [b.uid] })).id;
  const post = await a.send("Суббота", group);
  assert.equal((await b.sync()).groupAPI, 1);
  const edit = (who, data = {}, code = 200, room = group) =>
    who.api("groupProfile", { room, ...badge, ...data }, code);
  await edit(owner, {}, 403);
  await edit(other, {}, 403);
  await edit(b, {}, 403);
  await edit(a, {}, 403, a.uid);
  await edit(a, {}, 403, direct);
  await edit(owner, {}, 403, "general");
  for (const title of [
    null,
    {},
    ["a"],
    " ",
    "a".repeat(65),
    "Имя\nчата",
    "\u200b",
    "\u202eЧат",
  ]) {
    await edit(a, { title }, 400);
    await a.api("chat", { ids: [b.uid], title }, 400);
  }
  for (const data of [
    { base: "0" },
    { base: -1 },
    { base: 1.2 },
    { base: null },
    { about: 1 },
    { about: "a\nb\nc\nd\ne" },
    { about: "🐈".repeat(181) },
    { about: "\u202e" },
    { tone: "#abc" },
    { symbol: ["🎬"] },
    { tone: "" },
    { symbol: "🚫" },
  ])
    await edit(a, data, 400);
  assert.equal((await view(a, group)).title, "Свои");
  const source = await b.sync();
  const previous = source.rooms.find((r) => r.id === group);
  const updated = await edit(a, {
    title: "  " + title + " ",
    about: badge.about.replace("\n", "\r\n"),
  });
  assert.equal(updated.groupVersion, 1);
  assert((await edit(linked)).same);
  const delta = await b.sync(source.cursor);
  assert.equal(delta.cursor, source.cursor);
  assert.equal(delta.messages.length, 0);
  const changed = delta.rooms.find((r) => r.id === group);
  for (const k of ["title", "about", "tone", "symbol"])
    assert.equal(changed[k], badge[k]);
  for (const k of ["unread", "seen", "got", "alerts", "pinRank", "archive"])
    assert.equal(changed[k], previous[k]);
  assert(!(await other.sync()).rooms.some((m) => m.id === group));
  assert(
    !JSON.stringify(await other.sync()).includes(badge.about.split("\n")[0]),
  );
  assert.equal(
    (await linked.sync()).messages.find((m) => m.seq === post.seq).text,
    "Суббота",
  );
  assert.equal((await view(linked, group)).title, title);
  console.log(
    "PASS group access boundary, title, description, badge, Unicode, retry, linked profile and live metadata without changing receipts",
  );
  await a.api("member", { room: group, id: b.uid, role: "admin" });
  await a.api(
    "member",
    { room: group, id: b.uid, role: "remove", previous: "member" },
    409,
  );
  await a.api(
    "member",
    { room: group, id: b.uid, role: "member", previous: "" },
    409,
  );
  assert.equal((await view(b, group)).role, "admin");
  await edit(b, { title: "Киноклуб", base: 1, symbol: "☕" });
  await edit(a, { title: "Мой клуб", base: 1, tone: "amber" }, 409);
  const remote = await view(a, group);
  assert.equal(remote.title, "Киноклуб");
  assert.equal(remote.tone, "violet");
  assert.equal(remote.symbol, "☕");
  assert.equal(remote.groupVersion, 2);
  const long = "🪩".repeat(64),
    about = "🎨".repeat(180);
  await edit(a, { title: long, about, tone: "mint", symbol: "", base: 2 });
  assert.equal((await view(b, group)).title, long);
  await a.api("member", { room: group, id: b.uid, role: "member" });
  await edit(b, { base: 3 }, 403);
  const backup = dir + "/group-copy";
  assert((await run({ dir, to: backup })).ok);
  await stop();
  await start({ ...cfg, create: false });
  assert.equal((await view(a, group)).about, about);
  await edit(a, { base: 3, tone: "", symbol: "", about: "" });
  const cleanProfile = await view(b, group);
  assert.equal(cleanProfile.groupVersion, 4);
  for (const key of ["about", "tone", "symbol"]) assert(!cleanProfile[key]);
  await a.api("member", { room: group, id: b.uid, role: "remove" });
  await a.api(
    "member",
    { room: group, id: b.uid, role: "admin", previous: "member" },
    409,
  );
  assert(!(await view(b, group)));
  await edit(b, { base: 4 }, 403);
  console.log(
    "PASS simultaneous administrators, stale snapshot, demotion, restart, reset to collage and membership removal",
  );
  await stop();
  await start({ ...cfg, dir: backup, create: false });
  const restored = await view(owner, group);
  assert.equal(restored.title, long);
  assert.equal(restored.about, about);
  assert.equal(restored.tone, "mint");
  await a.api("sync", {}, 401);
  console.log(
    "PASS restored group info and badge without reusing old sessions",
  );
} finally {
  await clean();
}
