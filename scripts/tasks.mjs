import assert from "node:assert/strict";
import { Client, cfg, clean, owner, start, stop, url } from "./fixture.mjs";

function message(snapshot, seq) {
  const m = snapshot.messages.find((m) => m.seq === seq);
  assert(m, "Missing message " + seq);
  return m;
}

try {
  await start();
  const a = await new Client().join("Маша", "masha");
  const b = await new Client().join("Илья", "ilya");
  const outside = await new Client().join("Стас", "stas");
  const { id: room } = await owner.api("chat", {
    title: "Пресс-служба",
    ids: [a.uid, b.uid],
  });
  const reject = (extra, status = 400) =>
    a.api(
      "send",
      {
        room,
        cid: crypto.randomUUID(),
        text: "Заголовок",
        tasks: ["Снять видео"],
        ...extra,
      },
      status,
    );
  await reject({ room: a.uid }, 403);
  for (const text of [" ", "Я".repeat(121), null, 3]) await reject({ text });
  for (const tasks of [
    null,
    {},
    [],
    true,
    "нет",
    [" "],
    ["Я".repeat(161)],
    ["да", false],
    [{ title: "Подмена", done: true, assignee: b.uid }],
    Array(21).fill("А"),
  ])
    await reject({ tasks });
  for (const extra of [
    { options: ["Да", "Нет"] },
    { design: {} },
    { file: "123" },
    { sticker: "law-1" },
    { rain: true },
  ])
    await reject(extra);
  const max = await a.send("💡".repeat(120), room, {
    tasks: Array(20).fill("📷".repeat(160)),
  });
  assert.equal(message(await b.sync(), max.seq).tasks.length, 20);

  const root = await b.send("Кто берёт репортаж?", room);
  const request = {
    cid: crypto.randomUUID(),
    room,
    text: "  Подготовка  ",
    tasks: ["  Подобрать фотографии ", "Собрать текст", "Отправить выпуск"],
    reply: root.seq,
    quoteText: "репортаж",
  };
  const { seq } = await owner.api("send", request);
  assert.equal((await owner.api("send", request)).seq, seq);
  const target = { room, seq };
  const initial = await b.sync();
  const card = message(initial, seq);
  assert.equal(card.text, "Подготовка");
  assert.equal(card.reply, root.seq);
  assert.equal(card.quote, "репортаж");
  assert.deepEqual(
    card.tasks,
    request.tasks.map((title) => ({
      title: title.trim(),
      assignee: "",
      done: false,
    })),
  );
  assert.deepEqual(
    message(await b.api("history", { room, before: seq + 1 }), seq),
    card,
  );
  assert.deepEqual(
    message(await a.api("search", { room, query: "ФОТОГРАФИИ" }), seq),
    card,
  );
  const response = await a.send("План согласован", room, { reply: seq });
  assert.equal(message(await b.sync(), response.seq).quote, card.text);
  const task = (who, action, index = 0, status = 200) =>
    who.api("task", { ...target, index, action }, status);
  for (const index of [-1, 3, 0.1, "0", null, true, {}, []])
    await task(a, "take", index, 400);
  await a.api("task", { ...target, action: "take" }, 400);
  await task(a, "assign", 0, 400);
  await b.api("task", { room, seq: root.seq, index: 0, action: "take" }, 400);
  await task(outside, "take", 0, 403);
  await outside.api(
    "save",
    { room: outside.uid, cid: crypto.randomUUID(), seq },
    403,
  );
  assert(!(await outside.sync()).messages.some((m) => m.seq === seq));
  console.log(
    "PASS list bounds, server-owned items, idempotent send, replies, title search and room privacy",
  );

  const racers = [a, b];
  const answers = await Promise.all(
    racers.map((client) =>
      fetch(url + "/api/v1", {
        method: "POST",
        headers: client.headers,
        body: JSON.stringify({
          op: "task",
          ...target,
          index: 0,
          action: "take",
        }),
      }),
    ),
  );
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409]);
  await Promise.all(answers.map((res) => res.json()));
  const [winner, other] = answers[0].ok ? racers : [b, a];
  const delta = await owner.sync(initial.cursor);
  assert.equal(delta.full, false);
  assert.equal(message(delta, seq).tasks[0].assignee, winner.uid);
  await task(winner, "take");
  await task(other, "take", 0, 409);
  await task(owner, "take", 0, 409);
  for (const op of ["release", "finish", "reopen"])
    await task(other, op, 0, 403);
  await task(winner, "release");
  await task(other, "take");
  await task(owner, "release");
  await task(winner, "take");
  await task(owner, "finish");
  await task(winner, "release", 0, 409);
  await task(other, "take", 0, 409);
  await task(winner, "reopen");
  await task(winner, "finish");
  const completed = message(await owner.sync(), seq);
  assert.deepEqual(completed.tasks[0], {
    title: card.tasks[0].title,
    assignee: winner.uid,
    done: true,
  });
  console.log(
    "PASS simultaneous claims, author controls, assignee permissions and retry safety",
  );

  const { seq: copy } = await winner.api("save", {
    room: winner.uid,
    cid: crypto.randomUUID(),
    seq,
  });
  const saved = { room: winner.uid, seq: copy };
  await winner.api("task", { ...saved, index: 0, action: "reopen" }, 409);
  await winner.api("edit", { ...saved, text: "Замена" }, 409);
  await task(owner, "reopen");
  await task(owner, "finish", 1);
  await task(owner, "reopen", 1);
  await Promise.all([task(a, "take", 1), task(b, "take", 2)]);
  await a.api("edit", { ...target, text: "Не моё" }, 403);
  await owner.api("edit", { ...target, text: "Я".repeat(121) }, 400);
  await owner.api(
    "edit",
    { ...target, text: "Подмена", tasks: ["Подмена"] },
    400,
  );
  await owner.api("edit", { ...target, text: "План на завтра" });
  await b.api("delete", target, 403);
  await stop();
  await start({ ...cfg, create: false });
  const restored = await winner.sync();
  const original = message(restored, seq);
  assert.equal(original.text, "План на завтра");
  assert.deepEqual(
    original.tasks.map((item) => item.assignee),
    [winner.uid, a.uid, b.uid],
  );
  assert(original.tasks.every((item) => !item.done));
  const snapshot = message(restored, copy);
  assert(snapshot.frozen);
  assert.deepEqual(snapshot.tasks, completed.tasks);
  assert.equal(snapshot.text, completed.text);
  await owner.api("member", { room, id: other.uid, role: "remove" });
  await task(other, "take", 0, 403);
  await owner.api("delete", target);
  const removed = message(await winner.sync(restored.cursor), seq);
  assert(removed.deleted && !removed.tasks);
  await task(winner, "finish", 0, 410);
  assert.deepEqual(message(await winner.sync(), copy).tasks, completed.tasks);
  console.log(
    "PASS concurrent updates, heading-only edits, saved snapshots, restart, membership revocation and deletion",
  );
} finally {
  await clean();
}
