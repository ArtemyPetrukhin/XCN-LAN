import { start, owner, Client, clean } from "./fixture.mjs";
import assert from "node:assert/strict";

try {
  await start();
  const peer = await new Client().join("Маша", "masha");
  const outsider = await new Client().join("Нина", "nina");
  const { id: room } = await owner.api("chat", {
    title: "Лекторий",
    ids: [peer.uid],
  });
  assert.equal((await peer.sync()).aroundAPI, 1);
  const { seq: root } = await owner.send("День первый", room);
  const { seq: other } = await owner.send("День второй", room);
  const mains = [root, other],
    comments = [];
  for (let i = 0; i < 64; i++) {
    comments.push(
      (await peer.send("Комментарий " + i, room, { thread: root })).seq,
    );
    await owner.send("Не относится к первой ветке", room, { thread: other });
    mains.push((await owner.send("План " + i, room)).seq);
  }
  const around = (seq, who = peer, status = 200) =>
    who.api("around", { room, seq }, status);
  function validate(page, ids, i) {
    assert.deepEqual(
      page.messages.map((m) => m.seq),
      ids.slice(Math.max(i - 20, 0), i + 21),
    );
    assert.equal(page.seq, ids[i]);
    assert.equal(page.older, i > 20);
    assert.equal(page.newer, i + 21 < ids.length);
    assert(!page.messages.some((m) => m.deleted || m.contextOnly));
  }
  await owner.api("delete", { room, seq: mains.splice(15, 1)[0] });
  const removed = comments.splice(21, 1)[0];
  await peer.api("delete", { room, seq: removed });
  for (const ids of [mains, comments])
    for (const at of [0, 19, 20, 21, 31, ids.length - 21, ids.length - 1]) {
      const page = await around(ids[at]);
      assert.equal(page.thread, ids === comments ? root : 0);
      assert.equal(page.root?.seq, ids === comments ? root : undefined);
      validate(page, ids, at);
    }
  console.log(
    "PASS 41-row chronological windows with exact boundaries and independent root and thread neighbors",
  );
  const poll = await owner.send("Время?", room, {
    thread: root,
    options: ["Утром", "Вечером"],
    anonymous: true,
  });
  await peer.api("vote", { room, seq: poll.seq, index: 1 });
  const vote = await around(poll.seq, owner);
  const publicPoll = vote.messages.at(-1);
  assert.equal(publicPoll.totalVoters, 1);
  assert(!("votes" in publicPoll || "voters" in publicPoll));
  assert(!JSON.stringify(publicPoll).includes(peer.uid));
  assert.deepEqual((await around(poll.seq)).messages.at(-1).myVotes, [1]);
  const saved = (
    await peer.api("save", {
      room: peer.uid,
      seq: comments[0],
      cid: crypto.randomUUID(),
    })
  ).seq;
  const target = (await peer.api("around", { room: peer.uid, seq: saved }))
    .messages[0];
  assert.equal(target.source, room);
  assert.equal(target.original, comments[0]);
  await owner.api("delete", { room, seq: root });
  const orphan = await around(comments[0]);
  assert(orphan.root.deleted);
  assert(!orphan.root.text);
  await around(root, peer, 410);
  await around(removed, peer, 410);
  await around(removed, outsider, 403);
  const foreign = await owner.send("В другом чате");
  await around(foreign.seq, peer, 404);
  for (const bad of [0, -1, "1", 0.5, Number.MAX_SAFE_INTEGER + 1])
    await around(bad, peer, 400);
  const cookie = peer.headers;
  peer.headers = { ...cookie, "X-XCN-Device": "wrong" };
  await around(comments[0], peer, 401);
  peer.headers = cookie;
  await owner.api("member", { room, id: peer.uid, role: "remove" });
  await around(comments[0], peer, 403);
  assert.equal(
    (await peer.api("around", { room: peer.uid, seq: saved })).messages[0].seq,
    saved,
  );
  console.log(
    "PASS same-device requirement, privacy of votes, missing and deleted targets, retained comments and lost source access",
  );
} finally {
  await clean();
}
