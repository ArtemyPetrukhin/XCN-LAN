import assert from "node:assert/strict";
import { Client, clean, owner, start } from "./fixture.mjs";

const choices = {
  background: [
    "default",
    "graphite",
    "ocean",
    "forest",
    "plum",
    "sumi",
    "chrome",
    "dune",
    "grove",
  ],
  bubbles: ["neutral", "tint", "solid"],
  corners: [6, 16, 22],
  time: [true, false],
  density: ["tight", "normal", "wide"],
  pattern: ["none", "dots", "grid", "waves", "orbits"],
  intensity: [1, 14, 25],
  ink: [
    "#1ed760",
    "#83b9a5",
    "#51b4ff",
    "#b675ff",
    "#ff727c",
    "#ff983c",
    "#ff64ac",
  ],
  shape: ["round", "tail", "outline"],
  font: ["system", "round", "mono"],
};
function preset(index) {
  return Object.fromEntries(
    Object.entries(choices).map(([key, values]) => [
      key,
      values[index % values.length],
    ]),
  );
}
const design = preset(1);
try {
  await start();
  const a = await new Client().join("Оля", "olya");
  const b = await new Client().join("Гриша", "grisha");
  const { id: room } = await a.api("chat", { ids: [b.uid] });
  const partial = {
    ink: "",
    corners: 17,
    rooms: { [room]: { bubbles: "solid" } },
    rainEffect: true,
  };
  await b.api("prefs", { key: "chatStyle", value: partial });
  const { cursor } = await b.sync();
  const request = {
    room,
    cid: crypto.randomUUID(),
    design,
    text: "https://example.invalid/",
  };
  const { seq } = await a.api("send", request);
  assert.equal((await a.api("send", request)).seq, seq);
  const after = await b.sync(cursor);
  assert.equal(after.messages.length, 1);
  const [card] = after.messages;
  assert.equal(card.text, "Оформление чата");
  assert.deepEqual(card.design, design);
  assert.deepEqual(after.settings.chatStyle, partial);
  assert.deepEqual(
    (await b.api("search", { room, query: "ОФОРМЛЕНИЕ" })).messages,
    [card],
  );
  assert.deepEqual(
    (await b.api("history", { room, before: seq + 1 })).messages,
    [card],
  );
  for (let i = 0; i < choices.background.length; i++) {
    const { seq } = await a.api("send", {
      room,
      cid: crypto.randomUUID(),
      design: preset(i),
    });
    assert.deepEqual(
      (await b.sync()).messages.find((m) => m.seq === seq).design,
      preset(i),
    );
  }
  console.log(
    "PASS all design options, captions, search, history, retries and unchanged partial preferences",
  );

  const bad = (value, extra = {}) =>
    a.api(
      "send",
      { room, cid: crypto.randomUUID(), design: value, ...extra },
      400,
    );
  const motionFX = {kind:"silk", speed:2, amount:6, interact:true};
  for (const kind of ["fireflies","aurora","silk","dust","relief","wind","none"]) {
    const animated = {...design, motionFX:{...motionFX,kind}};
    const {seq} = await a.api("send", {room,cid:crypto.randomUUID(),design:animated});
    assert.deepEqual((await b.sync()).messages.find(m => m.seq === seq).design,animated);
  }
  for (const diff of [{kind:"fake"}, {speed:4}, {amount:0}, {amount:11}, {amount:1.5}, {speed:0}, {interact:1}, {url:"extra"}])
    await bad({...design, motionFX:{...motionFX,...diff}});
  await bad({...design, motionFX:null});
  console.log("PASS animated presets, bounds and backward compatibility");
  for (const value of [
    null,
    "theme",
    [],
    {},
    partial,
    { ...design, rooms: {} },
    { ...design, url: "https://example.invalid" },
  ])
    await bad(value);
  for (const key of Object.keys(design)) {
    const missing = { ...design };
    delete missing[key];
    await bad(missing);
    await bad({ ...design, [key]: null });
    await bad({ ...design, [key]: "https://example.invalid/" });
  }
  for (const extra of [
    { time: 1 },
    { corners: 5 },
    { corners: 23 },
    { corners: 7.5 },
    { corners: "7" },
    { intensity: 0 },
    { intensity: 26 },
    { intensity: 2.2 },
    { ink: "" },
    { ink: "#1ED760" },
    { ink: "#f0f0f0" },
    { pattern: " dots" },
    { font: ["system"] },
  ])
    await bad({ ...design, ...extra });
  for (const extra of [
    { file: "any" },
    { options: ["A", "B"] },
    { sticker: "law-1" },
    { rain: true },
  ])
    await bad(design, extra);
  await a.api("edit", { room, seq, text: "Замена" }, 409);
  await owner.api(
    "save",
    { room: owner.uid, seq, cid: crypto.randomUUID() },
    403,
  );
  const { seq: saved } = await b.api("save", {
    room: b.uid,
    seq,
    cid: crypto.randomUUID(),
  });
  await b.api("edit", { room: b.uid, seq: saved, text: "Замена" }, 409);
  await a.api("delete", { room, seq });
  const restored = await b.sync();
  assert(!restored.messages.find((m) => m.seq === seq).design);
  const copy = restored.messages.find((m) => m.seq === saved);
  assert.deepEqual(copy.design, design);
  assert.equal(copy.text, "Оформление чата");
  console.log(
    "PASS exact design schema, incompatible payload rejection, private copies, edit restrictions and deletion",
  );
} finally {
  await clean();
}
