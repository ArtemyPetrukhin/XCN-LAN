import assert from "node:assert/strict";
import { start, stop, owner, clean, cfg, Client } from "./fixture.mjs";

const pinned = async (user) => {
  const state = await user.sync();
  assert.equal(state.roomPinAPI, 1);
  assert(
    state.rooms.every(
      (r) =>
        Number.isSafeInteger(r.pinRank) &&
        r.pinRank >= 0 &&
        r.people.every((m) => !("pinRank" in m)),
    ),
  );
  return state.rooms
    .filter((r) => r.pinRank > 0)
    .sort((a, b) => b.pinRank - a.pinRank)
    .map((r) => r.id);
};
const change = (user, room, mode, code = 200) =>
  user.api("roomPin", { room, mode }, code);
try {
  await start();
  const member = await new Client().join("Оля", "ola");
  const linked = await new Client().join("", "ola", true, member);
  const outsider = await new Client().join("Кирилл", "kirill");
  const group = (await owner.api("chat", { title: "Свои", ids: [member.uid] }))
    .id;
  const second = (
    await owner.api("chat", { title: "Турнир", ids: [member.uid] })
  ).id;
  const direct = (await member.api("chat", { ids: [owner.uid] })).id;
  const post = await owner.send("Суббота в пять", group);
  const initial = await member.sync();
  const before = initial.rooms.find((r) => r.id === group);
  assert.equal(before.role, "member");
  assert.equal(before.pinRank, 0);
  assert.deepEqual(await pinned(member), []);
  await member.api("pin", { room: group, seq: post.seq }, 403);
  const pinnedRank = (await change(member, group, "pin")).pinRank;
  assert.equal(pinnedRank, 1);
  await change(linked, direct, "pin");
  const replay = await change(member, group, "pin");
  assert(replay.same && replay.pinRank === pinnedRank);
  assert.deepEqual(await pinned(linked), [direct, group]);
  assert.deepEqual(await pinned(owner), []);
  assert.deepEqual(await pinned(outsider), []);
  await change(outsider, group, "pin", 403);
  await change(member, member.uid, "pin", 400);
  for (const mode of [
    undefined,
    "",
    {},
    false,
    1,
    "pin ",
    "delete",
    ["first"],
  ]) {
    await change(member, group, mode, 400);
  }
  await change(member, second, "first", 409);
  let state = await member.sync();
  const after = state.rooms.find((r) => r.id === group);
  for (const key of ["unread", "seen", "alerts", "mentions", "mute", "archive"])
    assert.equal(after[key], before[key]);
  assert(!state.messages.find((m) => m.seq === post.seq)?.pin);
  assert.equal(state.cursor, initial.cursor);
  console.log(
    "PASS participant pins personal chats without pinning group messages or changing unread counts, filters or room privacy",
  );
  await change(member, group, "first");
  assert((await change(linked, group, "first")).same);
  await change(owner, group, "pin");
  await member.api("archive", { room: group, value: true });
  await owner.send("Собираемся", second);
  assert.deepEqual(await pinned(member), [group, direct]);
  assert((await linked.sync()).rooms.find((x) => x.id === group).archive);
  await linked.api("archive", { room: group, value: false });
  await stop();
  await start({ ...cfg, create: false });
  await owner.sync();
  assert.deepEqual(await pinned(linked), [group, direct]);
  assert.deepEqual(await pinned(owner), [group]);
  console.log(
    "PASS latest pin first, retry preserves order, promotion, linked account, archive, restart",
  );
  await Promise.all([
    change(member, second, "pin"),
    change(linked, "general", "pin"),
  ]);
  const concurrent = await pinned(member);
  assert.deepEqual(
    new Set(concurrent.slice(0, 2)),
    new Set([second, "general"]),
  );
  assert.equal(
    new Set(
      (await linked.sync()).rooms
        .filter((r) => r.pinRank)
        .map((r) => r.pinRank),
    ).size,
    4,
  );
  assert.deepEqual(concurrent, await pinned(linked));
  await change(member, second, "unpin");
  assert((await change(linked, second, "unpin")).same);
  await change(linked, second, "first", 409);
  await owner.api("member", { room: group, id: member.uid, role: "remove" });
  await change(member, group, "pin", 403);
  await owner.api("member", { room: group, id: member.uid, role: "member" });
  assert.deepEqual(await pinned(member), ["general", direct]);
  assert.deepEqual(await pinned(owner), [group]);
  console.log(
    "PASS atomic concurrent pins, stale promotion, mandatory removal on leaving group and safe rejoin",
  );
} finally {
  await clean();
}
