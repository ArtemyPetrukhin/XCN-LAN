import assert from "node:assert/strict";
import { start, stop, owner, clean, cfg, Client } from "./fixture.mjs";

try {
  await start();
  const member = await new Client().join("Эмма", "emma");
  const stranger = await new Client().join("Никита", "nikita");
  const room = (
    await owner.api("chat", { title: "День рождения", ids: [member.uid] })
  ).id;
  const snapshot = (state, id = room) => state.rooms.find((r) => r.id === id);
  const pin = (seq, value, client = owner, code = 200) =>
    client.api("pin", { room, seq, value }, code);
  const post = (await owner.send("Встречаемся у входа", room)).seq;
  const comment = (
    await member.send("Кто берёт термос?", room, { thread: post })
  ).seq;
  const fresh = (await owner.send("Улица Парковая", room)).seq;
  const here = (await owner.send("Другой чат")).seq;
  for (let index = 1; index <= 88; index++)
    await owner.send("Хронология " + index, room);
  const before = await member.sync();
  assert.equal(before.messagePinAPI, 1);
  assert.equal(snapshot(before).messagePin, undefined);
  await pin(post, true, member, 403);
  await pin(post, true, stranger, 403);
  await pin(here, true, owner, 404);
  for (const wrong of [null, "yes", 1, {}]) await pin(post, wrong, owner, 400);
  for (const wrong of [null, "1", true, 0, -7, 0.5])
    await pin(wrong, true, owner, 400);
  const results = await Promise.all(
    Array.from({ length: 12 }, () => pin(fresh, true)),
  );
  assert.equal(results.filter((x) => x.same).length, 11);
  const once = await member.sync(before.cursor);
  assert.equal(once.cursor, before.cursor + 1);
  assert.equal(once.messages.length, 1);
  assert.equal(once.messages[0].contextOnly, true);
  assert.equal(once.messages[0].pin, true);
  assert(!("pinOrder" in once.messages[0]));
  assert.equal(snapshot(once).unread, snapshot(before).unread);
  assert.equal(snapshot(once).pinRank, 0);
  await pin(post, true);
  await pin(comment, true);
  assert((await pin(fresh, true)).same);
  let cold = await member.sync();
  assert.deepEqual(snapshot(cold).messagePin, {
    count: 3,
    preview: "Кто берёт термос?",
    seq: comment,
    thread: post,
  });
  assert.equal(cold.messages.filter((m) => m.room === room).length, 60);
  assert(!cold.messages.some((m) => m.room === room && m.pin));
  assert.equal(snapshot(await stranger.sync()), undefined);
  assert(!JSON.stringify(await stranger.sync()).includes("термос"));
  assert.deepEqual(
    (await member.api("search", { room, filter: "pinned" })).messages.map(
      (m) => m.seq,
    ),
    [fresh, comment, post],
  );
  console.log(
    "PASS simultaneous pins, latest action, legacy history pages, comment, privacy and role checks",
  );
  const updated = "🙂".repeat(100);
  await member.api("edit", { room, seq: comment, text: updated });
  const edit = await member.sync(cold.cursor);
  assert.equal(snapshot(edit).messagePin.preview, "🙂".repeat(96));
  await member.api("delete", { room, seq: comment });
  assert.equal(snapshot(await member.sync()).messagePin.seq, post);
  await pin(comment, true, owner, 410);
  await pin(post, false);
  assert((await pin(post, false)).same);
  assert.equal(snapshot(await member.sync()).messagePin.seq, fresh);
  await owner.api("pin", { room, seq: fresh });
  assert.equal(snapshot(await member.sync()).messagePin, undefined);
  const name = "Билеты.txt";
  const file = await owner.upload(room, name, Buffer.from("пропуск"));
  const attachment = (await owner.send("", room, { file })).seq;
  await pin(attachment, true);
  await stop();
  await start({ ...cfg, create: false });
  assert.deepEqual(snapshot(await member.sync()).messagePin, {
    count: 1,
    preview: name,
    seq: attachment,
    thread: 0,
  });
  await owner.api("member", { room, id: member.uid, role: "remove" });
  assert.equal(snapshot(await member.sync()), undefined);
  await member.api("search", { room, filter: "pinned" }, 403);
  await owner.api("delete", { room, seq: attachment });
  assert.equal(snapshot(await owner.sync()).messagePin, undefined);
  console.log(
    "PASS live edit, Unicode excerpt, deletion fallback, legacy toggle, filename, restart and membership loss",
  );
} finally {
  await clean();
}
