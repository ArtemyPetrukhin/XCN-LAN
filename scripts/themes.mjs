import assert from "node:assert/strict";
import { start, stop, cfg, clean, Client } from "./fixture.mjs";
const uuid = () => crypto.randomUUID();
const design = {
  background: "ocean",
  bubbles: "solid",
  corners: 18,
  density: "tight",
  time: false,
  pattern: "dots",
  intensity: 10,
  ink: "#1ed760",
  shape: "tail",
  font: "round",
  motionFX: { kind: "wind", amount: 7, speed: 1, interact: false },
};
const api = (u, request = { mode: "list" }, code = 200) =>
  u.api("themeLibrary", request, code);
const create = (title) => ({ mode: "create", title, id: uuid(), design });
try {
  await start();
  const a = await new Client().join("Юля", "theme_a");
  const b = await new Client().join("", "theme_a", true, a);
  const other = await new Client().join("Паша", "theme_b");
  assert.deepEqual(await api(a), { version: 0, items: [], same: true });
  const first = create("  Тёплый вечер  ");
  const second = create("Озеро");
  const writes = await Promise.all([
    api(a, first),
    api(b, second),
    api(b, first),
  ]);
  assert.equal(writes.filter((x) => x.same).length, 1);
  const l = await api(a);
  assert.equal(l.version, 2);
  assert.deepEqual(
    l.items.map((t) => t.version),
    [2, 1],
  );
  const one = l.items.find((x) => x.id === first.id),
    two = l.items.find((x) => x.id === second.id);
  assert.deepEqual(one.design, design);
  assert.equal(one.title, "Тёплый вечер");
  const rename = {
    mode: "rename",
    id: first.id,
    title: "Тёмная вода",
    version: one.version,
  };
  const replace = {
    mode: "replace",
    id: second.id,
    design: { ...design, font: "mono" },
    version: two.version,
  };
  await api(other, rename, 409);
  await Promise.all([api(b, rename), api(a, replace)]);
  assert((await api(a, rename)).same);
  await api(a, { ...rename, title: "Чужая правка" }, 409);
  await api(a, { ...rename, mode: "remove", title: undefined }, 409);
  await api(a, first, 409);
  const revised = await api(b);
  assert.equal(revised.version, 4);
  assert.equal(
    revised.items.find((x) => x.id === second.id).design.font,
    "mono",
  );
  const sync = await b.sync();
  assert.equal(sync.rooms.find((r) => r.id === a.uid).themeRevision, 4);
  assert(
    !sync.rooms.some((r) => r.id !== a.uid && r.themeRevision !== undefined),
  );
  assert(!JSON.stringify(sync).includes("Тёмная вода"));
  assert(!JSON.stringify(await other.sync()).includes(first.id));
  assert.deepEqual((await api(other)).items, []);
  console.log(
    "PASS personal library, two devices, isolated revisions, simultaneous changes, lost confirmation and scoped access",
  );
  for (const title of ["", "  ", "a\nb", "м".repeat(41), 5])
    await api(a, create(title), 400);
  for (const d of [
    {},
    { ...design, rooms: {} },
    { ...design, ink: "" },
    { ...design, motionFX: { ...design.motionFX, amount: 12 } },
  ])
    await api(a, { ...create("Новая"), design: d }, 400);
  await api(a, create("оЗЕРО"), 409);
  assert.deepEqual(await api(b), revised);
  const remove = {
    mode: "remove",
    id: first.id,
    version: revised.items.find((x) => x.id === first.id).version,
  };
  assert.equal((await api(a, remove)).items.length, 1);
  assert((await api(b, remove)).same);
  await api(a, first, 409);
  assert.equal((await api(a)).version, 5);
  await stop();
  await start({ ...cfg, create: false });
  assert.equal((await api(a)).version, 5);
  await api(a, create("Тёмная вода"));
  for (let i = 2; i < 24; i++) await api(b, create("Пейзаж " + i));
  await api(b, create("Лес"), 400);
  assert.equal((await api(a)).items.length, 24);
  await api(other, first);
  assert.equal((await api(other)).items.length, 1);
  console.log(
    "PASS exact design, unique title, deleted themes stay removed, restart and independent 24-theme limit",
  );
} finally {
  await clean();
}
