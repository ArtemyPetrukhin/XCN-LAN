import assert from "node:assert/strict";
import { start, owner, Client, clean, cfg, stop } from "./fixture.mjs";
const id = () => crypto.randomUUID();
try {
  await start();
  const a = await new Client().join("Виктор", "library_test");
  const b = await new Client().join("", "library_test", true, a);
  const peer = await new Client().join("Мария", "library_other");
  const room = a.uid;
  const cmd = (user, details, code = 200) =>
    user.api("manageCollection", { room, cid: id(), ...details }, code);
  const current = (state) => state.rooms.find((r) => r.id === room);
  const version = async () => current(await a.sync()).collectionVersion;
  const create = (title) => ({ mode: "create", title });
  const rename = (name, title, version) => ({
    mode: "rename",
    name,
    title,
    version,
  });
  const remove = (name, version) => ({ mode: "remove", name, version });
  assert.equal(await version(), 0);
  const note = await a.send("Граница в семь", room);
  const first = { ...create("Вечер"), seq: note.seq, previous: "", cid: id() };
  await cmd(peer, first, 403);
  await cmd(a, { ...first, previous: "Ошибка" }, 409);
  assert.equal(await version(), 0);
  const batch = await Promise.all([
    cmd(a, first),
    cmd(b, create("Покупки")),
    cmd(a, first),
  ]);
  assert.equal(batch.filter((x) => x.same).length, 1);
  const added = await b.sync();
  assert.equal(current(added).collectionVersion, 2);
  assert.deepEqual(added.settings.collections.sort(), ["Вечер", "Покупки"]);
  assert.equal(current(added).savedCounts.byName["Вечер"], 1);
  await cmd(a, { ...first, title: "Вторая попытка" }, 409);
  await cmd(a, create("  ПОКУПКИ "), 409);
  for (const bad of [
    "",
    "   ",
    "Без подборки",
    "Все записи",
    "с\nновой строки",
    "🙂".repeat(51),
    "x".repeat(65),
    {},
  ]) {
    await cmd(a, create(bad), 400);
  }
  const foreign = await owner.send("Общая запись");
  await cmd(
    a,
    { ...create("Путешествия"), seq: foreign.seq, previous: "" },
    404,
  );
  assert.equal(await version(), 2);
  await cmd(a, rename("Вечер", "Лето", 2));
  await cmd(b, remove("Вечер", 2), 409);
  const moved = await a.sync(added.cursor);
  assert(!moved.full);
  assert.equal(
    moved.messages.find((x) => x.seq === note.seq).collection,
    "Лето",
  );
  await b.api(
    "collection",
    {
      room,
      seq: note.seq,
      version: 2,
      previous: "Вечер",
      collection: "Покупки",
    },
    409,
  );
  await b.api(
    "collection",
    { room, seq: note.seq, version: 3, previous: "", collection: "Покупки" },
    409,
  );
  await b.api(
    "collection",
    { room, seq: note.seq, version: 3, previous: "Лето", collection: "Чужая" },
    409,
  );
  await b.api("collection", {
    room,
    seq: note.seq,
    version: 3,
    previous: "Лето",
    collection: "Покупки",
  });
  await cmd(a, remove("Покупки", 3));
  const after = await a.sync();
  assert.equal(after.messages.find((x) => x.seq === note.seq).collection, "");
  assert.equal(current(after).savedCounts.total, 1);
  await cmd(a, create("Покупки"));
  await cmd(b, remove("Покупки", 3), 409);
  assert(!JSON.stringify(await peer.sync()).includes("Покупки"));
  console.log(
    "PASS concurrent add, atomically move note, replay, ownership, name limits, stale moves, delete keeps notes, repeated name",
  );
  const beforeLegacy = await version();
  await a.api("prefs", {
    key: "collections",
    value: ["Лето", "Покупки", "Бюро"],
  });
  assert.equal(await version(), beforeLegacy + 1);
  await a.api("prefs", { key: "collections", value: ["Лето", "Покупки"] });
  await cmd(b, remove("Лето", beforeLegacy), 409);
  const last = await version();
  for (let i = 0; i < 129; i++)
    await a.send("Черновик " + (i + 1), room, { collection: "Лето" });
  const base = await b.sync(),
    guest = await peer.sync();
  await cmd(a, rename("Лето", "Времена года", last));
  const big = await b.sync(base.cursor);
  assert(big.full);
  assert.equal(big.messages.filter((x) => x.room === room).length, 60);
  assert.equal(current(big).savedCounts.byName["Времена года"], 129);
  assert(!(await peer.sync(guest.cursor)).full);
  assert(!(await b.sync(big.cursor)).full);
  const request = { ...remove("Времена года", last + 1), cid: id() };
  await cmd(a, request);
  await stop();
  await start({ ...cfg, create: false });
  assert((await cmd(b, request)).same);
  assert.equal(await version(), last + 2);
  const restored = await b.sync();
  assert.equal(current(restored).savedCounts.total, 130);
  assert(
    restored.messages
      .filter((x) => x.room === room)
      .every((m) => !m.collection),
  );
  const history = await b.api("history", {
    room,
    before: Math.min(
      ...restored.messages.filter((x) => x.room === room).map((x) => x.seq),
    ),
  });
  assert(
    history.messages.length === 60 &&
      history.messages.every((m) => !m.collection),
  );
  console.log(
    "PASS legacy change invalidates confirmation, bounded private bulk sync, deletion of 129 assignments, restart and duplicate receipt",
  );
} finally {
  await clean();
}
