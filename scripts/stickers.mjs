import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client, cfg, clean, owner, start, stop } from "./fixture.mjs";

function message(snapshot, seq) {
  const m = snapshot.messages.find((item) => item.seq === seq);
  assert(m, "Missing message " + seq);
  return m;
}

async function testPack({ id, labels }) {
  const a = await new Client().join("Тая", "taya-" + id);
  const b = await new Client().join("Мирон", "miron-" + id);
  const { id: room } = await a.api("chat", { ids: [b.uid] });
  const { seq: intro } = await b.send("Как настроение?", room);
  const { cursor } = await b.sync();
  const ids = [];
  for (const [i, label] of labels.entries()) {
    const request = {
      cid: crypto.randomUUID(),
      room,
      sticker: id + "-" + (i + 1),
      ...(i === 0
        ? { reply: intro, silent: true }
        : { text: "Подмена подписи" }),
    };
    const { seq } = await a.api("send", request);
    ids.push(seq);
    assert.equal((await a.api("send", request)).seq, seq);
    const item = message(await b.sync(cursor), seq);
    assert.equal(item.sticker, request.sticker);
    assert.equal(item.text, "Стикер · " + label);
    assert.equal(item.uid, a.uid);
    const found = await b.api("search", { room, query: label.toUpperCase() });
    assert.equal(message(found, seq).sticker, request.sticker);
  }

  const transcript = await b.api("history", { room, before: ids.at(-1) + 1 });
  assert.deepEqual(
    transcript.messages.filter((m) => m.sticker).map((m) => m.seq),
    [...ids].reverse(),
  );
  const first = message(transcript, ids[0]);
  assert(first.silent);
  assert.equal(first.reply, intro);
  assert.equal(first.quote, "Как настроение?");
  assert.equal(first.author, b.uid);
  const response = await b.send("И тебя с пятницей!", room, {
    reply: first.seq,
  });
  assert.equal(message(await a.sync(), response.seq).quote, first.text);
  assert.equal(
    (await b.api("search", { room, query: "подмена" })).messages.length,
    0,
  );
  console.log(
    "PASS",
    id,
    labels.length,
    "sticker IDs, server captions, retries, delta, history, replies and caption search",
  );

  const reject = (extra) =>
    a.api(
      "send",
      { room, cid: crypto.randomUUID(), text: "fallback", ...extra },
      400,
    );
  for (const sticker of [
    null,
    false,
    1,
    {},
    [first.sticker],
    "",
    "unsupported-1",
    id + "-0",
    id + "-" + (labels.length + 1),
    id + "-01",
    first.sticker.toUpperCase(),
    " " + first.sticker,
    first.sticker + "\n",
    "../" + first.sticker,
    first.sticker + ".png",
  ]) {
    await reject({ sticker });
  }
  const file = await a.upload(room, "тест.txt", "тест");
  for (const extra of [{ file }, { options: ["Да", "Нет"] }, { rain: true }]) {
    await reject({ sticker: first.sticker, ...extra });
  }
  const target = { room, seq: first.seq };
  await a.api("edit", { ...target, text: "Замена" }, 409);
  await b.api("edit", { ...target, text: "Замена" }, 403);
  await b.api("delete", target, 403);
  await owner.api(
    "send",
    { room, cid: crypto.randomUUID(), sticker: first.sticker },
    403,
  );
  await owner.api(
    "save",
    { room: owner.uid, cid: crypto.randomUUID(), seq: first.seq },
    403,
  );
  assert(!(await owner.sync()).messages.some((m) => m.sticker));
  assert.equal((await b.sync(cursor)).messages.length, labels.length + 1);
  console.log(
    "PASS exact sticker allowlist, incompatible payload rejection, edit and private room restrictions",
  );

  await b.api("react", { ...target, emoji: "🔥" });
  assert.equal(message(await a.sync(), first.seq).reactions[b.uid], "🔥");
  const { seq: copy } = await b.api("save", {
    room: b.uid,
    cid: crypto.randomUUID(),
    seq: first.seq,
  });
  await b.api("edit", { room: b.uid, seq: copy, text: "Замена" }, 409);
  const before = await b.sync();
  await a.api("delete", target);
  const deleted = message(await b.sync(before.cursor), first.seq);
  assert(deleted.deleted && !deleted.sticker && !deleted.text);
  assert.equal(
    (await b.api("search", { room, query: first.text })).messages.length,
    0,
  );
  await stop();
  await start({ ...cfg, create: false });
  const restored = await b.sync();
  assert(message(restored, first.seq).deleted);
  const saved = message(restored, copy);
  assert.equal(saved.original, first.seq);
  assert.equal(saved.source, room);
  assert.equal(saved.author, a.uid);
  assert.equal(saved.sticker, first.sticker);
  assert.equal(saved.text, first.text);
  assert.equal(message(restored, ids.at(-1)).sticker, id + "-" + labels.length);
  console.log(
    "PASS reactions, saved sticker copies, deletion and restart persistence",
  );
}

try {
  const packs = JSON.parse(
    readFileSync(new URL("./sticker-packs.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(packs.map((pack) => pack.id).sort(), ["law", "wtf"]);
  assert.equal(
    packs.find((pack) => pack.id === "law").labels[0],
    "Центр Вселенной",
  );
  assert.equal(
    packs.find((pack) => pack.id === "wtf").labels[2],
    "Пельмень одобряет",
  );
  await start();
  for (const pack of packs) {
    assert.equal(pack.labels.length, 9);
    await testPack(pack);
  }
} finally {
  await clean();
}
