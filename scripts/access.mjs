import { start, clean, owner, Client, url } from "./fixture.mjs";
import assert from "node:assert/strict";
try {
  await start();
  await owner.sync();
  const previous = await new Client().join("Надя", "надя.я");
  const viewer = await new Client().join("Ася", "asya");
  const linkedOwner = await new Client().join("", "vera", true);
  const pendingLinks = [];
  for (let i = 0; i < 2; i++) {
    const device = new Client();
    const claim = await device.api("join", { link: true, nick: "asya" });
    pendingLinks.push({ device, ...claim });
  }
  for (let i = 0; i < 12; i++) {
    const { tickets } = await viewer.sync();
    assert.deepEqual(
      tickets.map((t) => t.code),
      pendingLinks.map((t) => t.code),
    );
    assert(tickets.every((t) => t.link && !t.assisted));
    assert.equal((await owner.sync()).tickets.length, 0);
  }
  for (const claim of pendingLinks) {
    const [first] = (await viewer.sync()).tickets;
    assert.equal(first.code, claim.code);
    await viewer.api("deny", { id: first.id });
    await claim.device.api("claim", { key: claim.key }, 403);
  }
  console.log("PASS stable device request order, same account only");
  const room = (await owner.api("chat", { ids: [previous.uid] })).id;
  const saved = (await previous.send("заметка", previous.uid)).seq;
  const { seq } = await owner.send(
    "email@asya.ru @НАДЯ.Я. @надя.я! @asya",
    room,
    { mentions: [viewer.uid] },
  );
  let s = await previous.sync();
  const entry = (s) => s.rooms.find((x) => x.id === room);
  assert.deepEqual(s.messages.find((x) => x.seq === seq).mentions, [
    previous.uid,
  ]);
  assert.equal(entry(s).mentions, 1);
  await owner.api("edit", { room, seq, text: "без тега" });
  assert.equal(entry(await previous.sync()).mentions, 0);
  await owner.api("edit", { room, seq, text: "привет @надя.я" });
  assert.equal(entry(await previous.sync()).mentions, 1);
  await previous.api("ack", { room, seq, read: true });
  assert.equal(entry(await previous.sync()).mentions, 0);
  const file = await owner.upload(
    room,
    "план.png",
    Buffer.from("89504e470d0a1a0a", "hex"),
  );
  const { seq: img } = await owner.send("фото", room, { file });
  assert.equal(
    (await previous.api("media", { room, filter: "photo" })).messages[0].seq,
    img,
  );
  assert.equal(
    (await previous.api("media", { room, before: img })).messages.length,
    0,
  );
  assert.equal(
    (await previous.api("media", { room, filter: "audio" })).messages.length,
    0,
  );
  await viewer.api("media", { room }, 403);
  await previous.api("media", { room, filter: "invalid" }, 400);
  await owner.api("delete", { room, seq: img });
  assert.equal((await previous.api("media", { room })).messages.length, 0);
  const fresh = new Client();
  const request = { link: true, nick: "@Надя.я", assisted: true };
  await fresh.api("join", { ...request, nick: "vera" }, 403);
  await fresh.api("join", { ...request, recovery: "extra" }, 400);
  const stale = await fresh.api("join", { link: true, nick: request.nick });
  const t = (await previous.sync()).tickets[0];
  assert.equal(t.link, true);
  await previous.api("approve", { id: t.id });
  const first = await fresh.api("join", request);
  const q = (await owner.sync()).tickets.find((x) => x.assisted);
  assert(q && !q.code && !q.link);
  assert(!(await viewer.sync()).tickets.length);
  assert(!(await linkedOwner.sync()).tickets.length);
  await linkedOwner.api("approve", { id: q.id, code: first.code }, 403);
  await previous.api("approve", { id: q.id, code: first.code }, 410);
  await owner.api("approve", { id: q.id }, 403);
  assert((await fresh.api("claim", { key: first.key })).waiting);
  await owner.api("deny", { id: q.id });
  await fresh.api("claim", { key: first.key }, 403);
  const invalidAttempts = await fresh.api("join", request);
  const deniedId = (await owner.sync()).tickets.find((t) => t.assisted).id;
  for (let attempt = 0; attempt < 3; attempt++)
    await owner.api("approve", { id: deniedId, code: "------" }, 403);
  await owner.api("approve", { id: deniedId, code: invalidAttempts.code }, 410);
  await fresh.api("claim", { key: invalidAttempts.key }, 403);
  const priorCode = (await previous.api("recovery")).recovery;
  const second = await fresh.api("join", request);
  const pending = (await owner.sync()).tickets.find((x) => x.assisted);
  await owner.api("approve", {
    id: pending.id,
    code: second.code.toLowerCase(),
  });
  await previous.sync();
  await fresh.api("claim", { key: second.key });
  await previous.api("sync", {}, 401);
  await fresh.api("claim", { key: second.key }, 410);
  await fresh.api("claim", { key: stale.key }, 410);
  s = await fresh.sync();
  assert.equal(s.me, previous.uid);
  assert(s.messages.some((m) => m.seq === saved));
  assert(s.messages.some((m) => m.seq === seq));
  await fresh.api("logout");
  await fresh.api(
    "join",
    { nick: request.nick, link: true, recovery: priorCode },
    403,
  );
  const third = await fresh.api("join", request);
  await owner.api("approve", {
    id: (await owner.sync()).tickets.find((x) => x.assisted).id,
    code: third.code,
  });
  await fresh.api("claim", { key: third.key });
  assert.equal((await fresh.sync()).me, previous.uid);
  console.log(
    "PASS assisted recovery from lost session and after logout, owner Mac only, replay and old session rejection, mentions and private media",
  );
} finally {
  await clean();
}
