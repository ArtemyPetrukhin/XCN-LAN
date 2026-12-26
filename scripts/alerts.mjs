import { start, stop, owner, cfg, clean, Client } from "./fixture.mjs";
import assert from "node:assert/strict";
try {
  await start();
  const a = await new Client().join("Ира", "ira");
  const linked = await new Client().join("Ира", "ira", true, a);
  const b = await new Client().join("Денис", "denis");
  const room = (
    await owner.api("chat", { title: "Фотолаборатория", ids: [a.uid] })
  ).id;
  const state = async (who, id = room) =>
    (await who.sync()).rooms.find((x) => x.id === id);
  const expected = async (who, mode, id = room) => {
    const data = await state(who, id);
    assert.equal(data.alerts, mode);
    assert.equal(!!data.mute, mode !== "all");
    assert(
      data.people.every(
        (person) => !("mute" in person) && !("alerts" in person),
      ),
    );
  };
  assert.equal((await owner.sync()).alertAPI, 1);
  await expected(a, "all");
  await a.api("alerts", { room, mode: "important" });
  await expected(linked, "important");
  await expected(a, "all", "general");
  await expected(owner, "all");
  await b.api("alerts", { room, mode: "off" }, 403);
  for (const mode of [
    null,
    1,
    false,
    {},
    [],
    ["important"],
    "",
    "ALL",
    "all ",
    "mentions",
    "2",
    "later",
  ]) {
    await a.api("alerts", { room, mode }, 400);
  }
  await expected(a, "important");
  await owner.send("Будем после шести", room);
  await owner.send("@ira, подойдёшь?", room);
  const unread = await state(a);
  assert.equal(unread.mentions, 1);
  assert.equal(unread.unread, 2);
  await linked.api("alerts", { room, mode: "off" });
  await expected(a, "off");
  assert.equal((await state(a)).unread, 2);
  await linked.api("mute", { room, value: false });
  await expected(a, "all");
  await linked.api("mute", { room, value: true });
  await expected(a, "off");
  await linked.api("alerts", { room, mode: "important" });
  await a.api("archive", { room, value: true });
  await expected(a, "important");
  assert((await state(a)).archive);
  console.log(
    "PASS per-chat notification choices on linked devices, privacy, archived room, counters and legacy mute",
  );
  await stop();
  await start({ ...cfg, create: false });
  await expected(linked, "important");
  await expected(owner, "all");
  await owner.api("member", { room, id: a.uid, role: "remove" });
  await a.api("alerts", { room, mode: "off" }, 403);
  assert.equal(await state(linked), undefined);
  await owner.api("member", { room, id: a.uid, role: "member" });
  await expected(linked, "all");
  console.log(
    "PASS notifications after restart, denied access, removal and rejoining",
  );
} finally {
  await clean();
}
