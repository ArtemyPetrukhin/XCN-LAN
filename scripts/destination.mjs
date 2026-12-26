import assert from "node:assert/strict";
import { start, stop, clean, cfg, Client } from "./fixture.mjs";
const id = () => crypto.randomUUID();
try {
  await start();
  const a = await new Client().join("Любовь", "seaside");
  const b = await new Client().join("", "seaside", true, a);
  const other = await new Client().join("Таня", "lake");
  const room = a.uid;
  const command = (mode, data) =>
    b.api("manageCollection", { room, cid: id(), mode, ...data });
  const state = async (user = a) => {
    const snapshot = await user.sync();
    assert(!snapshot.rooms.some((r) => r.kind !== "saved" && r.collectionKeys));
    return snapshot.rooms.find((r) => r.id === user.uid);
  };
  const keys = async (user) => (await state(user)).collectionKeys;
  const from = "Каникулы",
    after = "Сочи";
  const first = await command("create", { title: from });
  const key = (await keys())[from];
  assert.match(key, /^[0-9a-f]{32}$/);
  const queued = { cid: id(), collection: from, collectionKey: key };
  const second = await command("rename", {
    name: from,
    title: after,
    version: first.version,
  });
  assert.deepEqual(await keys(), { [after]: key });
  assert.deepEqual(await keys(other), {});
  await stop();
  await start({ ...cfg, create: false });
  assert.deepEqual(await keys(b), { [after]: key });
  const sent = await a.send("Позвонить в гостиницу", room, queued);
  assert(!sent.unfiled);
  assert.deepEqual((await state()).savedCounts, {
    total: 1,
    byName: { [after]: 1 },
  });
  const kept = await command("remove", {
    name: after,
    version: second.version,
  });
  await command("create", { title: from });
  const next = (await keys())[from];
  assert.notEqual(next, key);
  const same = await a.send("Позвонить в гостиницу", room, queued);
  assert.equal(same.seq, sent.seq);
  const late = await a.send("Закат в семь", room, { ...queued, cid: id() });
  assert(late.unfiled);
  assert.deepEqual((await state()).savedCounts, {
    total: 2,
    byName: { [from]: 0 },
  });
  await other.send("Свои планы", other.uid, { collectionKey: next });
  const foreign = await other.sync();
  assert.equal(
    foreign.messages.find((m) => m.text === "Свои планы").collection,
    "",
  );
  assert(!JSON.stringify(foreign).includes(next));
  await a.api(
    "send",
    { cid: id(), room: "general", text: "Без подборки", collectionKey: next },
    403,
  );
  await a.api(
    "send",
    { cid: id(), room, text: "Без подборки", collectionKey: [] },
    400,
  );
  console.log(
    "PASS retry after rename and restart, deleted and recreated names never capture delayed notes, isolation",
  );
  const legacy = async (value) => a.api("prefs", { key: "collections", value });
  await legacy([from, "__proto__", "toString", "Лето"]);
  const map = await keys();
  assert.equal(map[from], next);
  assert.equal(new Set(Object.values(map)).size, 4);
  await a.send("Лето", room, { collectionKey: map["__proto__"] });
  assert.equal((await state()).savedCounts.byName["__proto__"], 1);
  await legacy(["Лето", from]);
  await legacy([from, "__proto__", "Лето"]);
  const later = await keys();
  assert.notEqual(later["__proto__"], map["__proto__"]);
  assert.equal(later["Лето"], map["Лето"]);
  assert.equal(later[from], next);
  assert(kept.version < (await state()).collectionVersion);
  console.log(
    "PASS old client reorders, removes, and recreates reserved JavaScript names without reusing keys",
  );
} finally {
  await clean();
}
