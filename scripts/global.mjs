import assert from "node:assert/strict";
import { start, owner, Client, clean } from "./fixture.mjs";

try {
  await start();
  await owner.sync();
  const member = await new Client().join("Лия Морева", "liya");
  const other = await new Client().join("Илья Белов", "ilyab");
  assert.equal((await member.sync()).globalSearchAPI, 1);
  const { id: room } = await owner.api("chat", {
    title: "Поездка",
    ids: [member.uid],
  });
  const { id: secret } = await owner.api("chat", { ids: [other.uid] });
  await other.send("Паром в 21:00. Только для двоих", secret);
  await other.send("Билет на паром", other.uid);
  const query = "ПАРОМ";
  const search = (args = {}, who = member, status = 200) =>
    who.api("searchAll", { query, ...args }, status);
  const seqs = async (...args) =>
    (await search(...args)).messages.map((m) => m.seq);
  assert.deepEqual(await seqs(), []);
  assert.equal((await seqs({}, other)).length, 2);
  const { seq: root } = await owner.send("Встреча у реки", room);
  const { seq: comment } = await member.send("На пароме", room, {
    thread: root,
  });
  const copy = await member.api("save", {
    room: member.uid,
    seq: comment,
    cid: crypto.randomUUID(),
  });
  const { seq: task } = await owner.send("До поездки", room, {
    tasks: ["Купить билет на паром"],
  });
  const { seq: poll } = await owner.send("Как добраться?", room, {
    options: ["Паром", "Мост"],
    anonymous: true,
  });
  await member.api("vote", { room, seq: poll, index: 1 });
  const { seq: file } = await owner.send("", room, {
    file: await owner.upload(room, "ПаРоМ.pdf", Buffer.from("Привет")),
  });
  const { seq: gone } = await owner.send("Паром", room);
  await owner.api("delete", { room, seq: gone });
  await member.api("archive", { room, value: true });
  assert.deepEqual(await seqs(), [file, poll, task, copy.seq, comment]);
  assert.deepEqual(await seqs({ filter: "comments" }), [comment]);
  assert.deepEqual(await seqs({ filter: "files" }), [file]);
  assert.deepEqual(await seqs({ filter: "tasks" }), [task]);
  assert.deepEqual(await seqs({ author: owner.uid }), [file, poll, task]);
  const ballot = (await search({ filter: "polls" })).messages[0];
  assert.equal(ballot.match, "Паром");
  assert.equal(ballot.field, "option");
  assert(!("myVotes" in ballot || "file" in ballot || "text" in ballot));
  const previews = (await search()).messages;
  assert.deepEqual(
    previews.map((x) => x.field),
    ["filename", "option", "task", "text", "text"],
  );
  assert.deepEqual(
    previews.map((x) => x.match),
    ["ПаРоМ", "Паром", "паром", "паром", "паром"],
  );
  assert(!("votes" in ballot || "voters" in ballot));
  assert.deepEqual(
    (await search({}, other)).messages.map((m) => m.room),
    [other.uid, secret],
  );
  console.log(
    "PASS archived chat, own saved copy, thread, filename, tasks and anonymous options, no cross-account results",
  );

  const unicode = "🌊".repeat(4000) + " ЛЁД у причала! " + "з".repeat(500);
  await member.send(unicode, room);
  const excerpt = (await search({ query: "лёд" })).messages[0];
  assert.equal(excerpt.match, "ЛЁД");
  assert(excerpt.lead.startsWith("…") && excerpt.tail.endsWith("…"));
  assert(
    !JSON.stringify(excerpt).includes("�") &&
      JSON.stringify(excerpt).length < 520,
  );
  const ids = [];
  await member.send("Дневник\n\n\n\n\nДва острова\t\tи залив", room);
  const lines = (await search({ query: "два острова" })).messages[0];
  assert.deepEqual(
    [lines.lead, lines.match, lines.tail],
    ["Дневник ", "Два острова", " и залив"],
  );
  for (let i = 0; i < 92; i++) {
    ids.unshift(
      (await owner.send("пересадка-" + i, i % 2 ? room : "general")).seq,
    );
  }
  const seen = [];
  let before = 0;
  for (let i = 0; i < 4; i++) {
    const page = await search({ query: "пересадка-", before });
    assert.equal(page.more, i < 3);
    assert.equal(page.messages.length, i === 3 ? 2 : 30);
    seen.push(...page.messages.map((m) => m.seq));
    before = seen.at(-1);
    if (i === 0) await owner.send("Пересадка-на-новый", "general");
  }
  assert.deepEqual(seen, ids);
  const { seq: once } = await owner.send("Паром в восемь", "general");
  assert.deepEqual(await seqs({ filter: "comments" }), [comment]);
  await owner.api("member", { room, id: member.uid, role: "remove" });
  assert.deepEqual(await seqs(), [once, copy.seq]);
  await owner.api("edit", {
    room: "general",
    seq: once,
    baseText: "Паром в восемь",
    text: "Встреча отменена",
  });
  assert.deepEqual(await seqs(), [copy.seq]);
  for (const bad of [
    { query: "   " },
    { query: false },
    { before: -1 },
    { room: secret },
    { thread: root },
    { collection: "Мои" },
    { filter: "nope" },
  ]) {
    await search(bad, member, 400);
  }
  await member.api("search", { query }, 403);
  member.headers["X-XCN-Device"] = "different";
  await search({}, member, 401);
  console.log(
    "PASS ordered pages, new message during pagination, membership change, edits, invalid parameters and wrong device",
  );
} finally {
  await clean();
}
