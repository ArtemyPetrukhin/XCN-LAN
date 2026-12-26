import assert from "node:assert/strict";
import { Client, start, stop, cfg, clean } from "./fixture.mjs";
try {
  await start();
  const a = await new Client().join("Елена", "atelier");
  const b = await new Client().join("", "atelier", true, a);
  const peer = await new Client().join("Андрей", "atelier_guest");
  const room = (
    await a.api("chat", { title: "Поездка на юг", ids: [peer.uid] })
  ).id;
  const privateRoom = (await a.api("chat", { ids: [peer.uid] })).id;
  const guest = await new Client().join("Даша", "traveller");
  const current = async (user = a) => (await user.sync()).settings.chatStyle;
  const apply = (u, styleChanges, code = 200, value = {}) =>
    u.api("prefs", { key: "chatStyle", value, styleChanges }, code);
  const edit = (scope, values, replace) => ({ scope, values, replace });
  const old = {
    font: "round",
    rainEffect: true,
    rooms: { [privateRoom]: { shape: "tail" } },
  };
  await a.api("prefs", { key: "chatStyle", value: old });
  const snapshots = await Promise.all([a, b].map(current));
  const actions = [
    edit("general", { background: "ocean" }),
    edit(room, { background: "forest" }),
    edit("", { intensity: 11 }),
    edit("general", { corners: 13 }),
    edit("general", { ink: "" }),
    edit("", { time: false }),
    edit(room, { density: "tight" }),
    edit(privateRoom, { bubbles: "solid" }),
    edit(room, {
      motionFX: { kind: "wind", amount: 8, speed: 2, interact: false },
    }),
  ];
  await Promise.all(
    actions.map((x, i) => apply(i % 2 ? a : b, [x], 200, snapshots[i % 2])),
  );
  const style = await current(b);
  assert.deepEqual(style, {
    ...old,
    intensity: 11,
    time: false,
    rooms: {
      [privateRoom]: { shape: "tail", bubbles: "solid" },
      general: { background: "ocean", ink: "", corners: 13 },
      [room]: {
        background: "forest",
        density: "tight",
        motionFX: { kind: "wind", amount: 8, speed: 2, interact: false },
      },
    },
  });
  assert.equal(await current(peer), undefined);
  const res = await apply(b, [
    edit("general", {}, true),
    edit("general", { font: "mono" }),
    edit(room, { corners: 9 }, true),
  ]);
  assert.deepEqual(res.style.rooms.general, { font: "mono" });
  assert.deepEqual(res.style.rooms[room], { corners: 9 });
  assert.deepEqual(res.style.rooms[privateRoom], style.rooms[privateRoom]);
  await apply(a, [edit(room, {}, true)]);
  assert(!Object.hasOwn((await current()).rooms, room));
  console.log(
    "PASS simultaneous edits in two sessions, same and different rooms, partial global style, exact replace, inherited style and reset",
  );
  const before = await current();
  await apply(guest, [edit(room, { pattern: "grid" })], 403);
  await apply(
    a,
    [edit("", { shape: "tail" }), edit("removed", { corners: 9 })],
    403,
  );
  for (const bad of [
    [],
    null,
    "theme",
    [{ values: { font: "mono" } }],
    [edit("", { rooms: {} })],
    [edit("", {}, true)],
    [edit("general", { rainEffect: true })],
    [edit("", { rainEffect: "yes" })],
    [edit("", { intensity: 99 })],
    [edit("", { motionFX: { kind: "wind" } })],
    [edit("", { ink: "#ff9900" })],
    [edit("general", { font: "round" }, "yes")],
    [edit("", { corners: 6 }), edit(room, { font: "bad" })],
  ])
    await apply(a, bad, 400);
  assert.deepEqual(await current(), before);
  assert.equal(await current(guest), undefined);
  await stop();
  await start({ ...cfg, create: false });
  assert.deepEqual(await current(b), before);
  console.log(
    "PASS private style ownership, invalid input cannot commit preceding changes, restart",
  );
} finally {
  await clean();
}
