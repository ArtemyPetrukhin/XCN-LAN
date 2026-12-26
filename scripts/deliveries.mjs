import assert from "node:assert/strict";
import { start, owner, Client, clean } from "./fixture.mjs";
try {
  await start();
  const a = await new Client().join("Маша", "masha");
  const b = await new Client().join("Коля", "kolya");
  const tandem = await new Client().join("", "masha", true, a);
  const target = (await owner.api("chat", { title: "Театр", ids: [a.uid] })).id;
  const refused = (await owner.api("chat", { title: "Секрет", ids: [b.uid] }))
    .id;
  const removed = (
    await owner.api("chat", { title: "До свидания", ids: [a.uid, b.uid] })
  ).id;
  const first = (await owner.send("Билет", target)).seq;
  const second = (
    await owner.send("@masha Подтверди", target, { thread: first })
  ).seq;
  const hidden = (await owner.send("Скрыто", refused)).seq;
  const other = (await owner.send("На связи")).seq;
  const old = (await owner.send("Пока", removed)).seq;
  assert.equal((await a.sync()).deliveryAPI, 1);
  const group = async (viewer, room) =>
    (await viewer.sync()).rooms.find((r) => r.id === room);
  const mark = (items, status = 200, reader = a) =>
    reader.api("delivered", { items }, status);
  await owner.api("member", { room: removed, id: a.uid, role: "remove" });
  for (const items of [
    null,
    "строка",
    {},
    [],
    { [target]: -1 },
    { [target]: 1.2 },
    { "": 1 },
    Object.fromEntries(
      Array.from({ length: 129 }, (_, i) => ["room" + i, first]),
    ),
  ])
    await mark(items, 400);
  await a.api("delivered", { items: { [target]: second }, read: true }, 400);
  assert.equal((await group(tandem, target)).got, 0);

  const pairs = {
    [target]: second,
    [refused]: hidden,
    [removed]: old,
    general: other,
    missing: 7382,
  };
  const ok = await mark(pairs);
  assert(ok.ok);
  assert.deepEqual(await mark(pairs), { same: true });
  const state = await group(tandem, target);
  assert.equal(state.got, second);
  assert.equal(state.seen, 0);
  assert.equal(state.unread, 2);
  assert.equal(state.mentions, 1);
  assert.equal((await group(tandem, "general")).got, other);
  assert.equal(
    (await group(owner, target)).people.find((p) => p.uid === a.uid).got,
    second,
  );
  assert(!JSON.stringify(await a.sync()).includes("Скрыто"));
  assert(!(await group(tandem, removed)));
  assert((await mark({ [target]: first, general: hidden })).same);
  assert((await mark({ [refused]: hidden })).same);
  assert((await mark({ [target]: hidden })).same);
  await a.api("ack", { seq: first, room: target, read: true });
  const after = await group(tandem, target);
  assert.equal(after.seen, first);
  assert.equal(after.got, second);
  assert.equal(after.unread, 1);
  console.log(
    "PASS delivery fan-out, stale membership, cross-room sequence, privacy, read and mention independent",
  );
  const next = (await owner.send("Выход", target)).seq;
  const end = (await owner.send("Занавес", target)).seq;
  await Promise.all([
    mark({ [target]: next }),
    mark({ [target]: end }, 200, tandem),
    mark({ [target]: first }),
  ]);
  const updated = await group(a, target);
  assert.equal(updated.got, end);
  assert.equal(updated.seen, first);
  assert.equal(updated.mentions, 1);
  const rev = (await a.sync()).cursor;
  await mark({ [target]: end });
  assert.equal((await a.sync()).cursor, rev);
  console.log(
    "PASS same account concurrent delivery batches only advance, idempotent cursor",
  );
} finally {
  await clean();
}
