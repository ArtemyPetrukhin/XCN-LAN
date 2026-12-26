import assert from "node:assert/strict";
import { Client, start, owner, clean, url } from "./fixture.mjs";

try {
  await start();
  const me = await new Client().join("Лев Степанов", "lev");
  const second = await new Client().join("", "lev", true, me);
  const room = "general";
  const baseText = "Встречаемся в пять 👋";
  const { seq } = await me.send(baseText);
  const ref = { room, seq };
  const variants = ["Встречаемся в шесть", "Давайте у входа"];
  const latest = async () =>
    (await me.sync()).messages.find((m) => m.seq === seq);
  async function attempt(client, text) {
    const res = await fetch(url + "/api/v1", {
      method: "POST",
      headers: client.headers,
      body: JSON.stringify({ op: "edit", ...ref, baseText, text }),
    });
    return { status: res.status, response: await res.json(), text };
  }
  const both = await Promise.all([
    attempt(me, variants[0]),
    attempt(second, variants[1]),
  ]);
  const [saved, conflict] = both.sort((a, b) => a.status - b.status);
  assert.equal(saved.status, 200);
  assert.equal(conflict.status, 409, "lost another device's edit");
  assert.equal(conflict.response.currentText, saved.text);
  assert.equal((await latest()).text, saved.text);
  const forbidden = await owner.api(
    "edit",
    { ...ref, baseText, text: "Чужой текст" },
    403,
  );
  assert.equal(forbidden.currentText, undefined);
  await me.api(
    "edit",
    { ...ref, baseText: 42, text: "Неправильный формат" },
    400,
  );
  // Repeating the original request after losing a success response is safe.
  const retry = await me.api("edit", { ...ref, baseText, text: saved.text });
  assert(retry.same);
  await owner.api("react", { ...ref, emoji: "🙌" });
  await me.api("edit", { ...ref, baseText: saved.text, text: conflict.text });
  assert.equal((await latest()).text, conflict.text);
  assert.equal(Object.values((await latest()).reactions)[0], "🙌");
  // A legacy client may omit the new field.
  await me.api("edit", { ...ref, text: "Обновлено в 1.3" });
  assert.equal((await latest()).text, "Обновлено в 1.3");
  await me.api("edit", { ...ref, text: "" }, 400);
  await me.api("delete", ref);
  const deleted = await second.api(
    "edit",
    { ...ref, baseText, text: "Попытка" },
    410,
  );
  assert.equal(deleted.currentText, undefined);
  console.log(
    "PASS concurrent edits across two linked devices, retries, ownership, reactions and 1.3 compatibility",
  );
  const file = await me.upload(room, "План.txt", Buffer.from("Файл с планом"));
  const photo = await me.send("", room, { file });
  const target = { room, seq: photo.seq };
  const caption = "Проверь, @vera";
  await me.api("edit", { ...target, text: caption, baseText: "" });
  const lookup = async () =>
    (await owner.sync()).messages.find((m) => m.seq === photo.seq);
  assert.deepEqual((await lookup()).mentions, [owner.uid]);
  await me.api("edit", target, 400);
  await me.api("edit", { ...target, text: null }, 400);
  await owner.api("edit", { ...target, text: "" }, 403);
  assert.equal((await lookup()).text, caption);
  await me.api("edit", { ...target, text: "", baseText: caption });
  assert.equal((await lookup()).text, "");
  assert.equal((await lookup()).mentions, undefined);
  assert.equal((await lookup()).file, file);
  assert.equal(await (await owner.file(file)).text(), "Файл с планом");
  console.log(
    "PASS caption addition and removal preserve file, clear mentions and reject missing text",
  );
} finally {
  await clean();
}
