import assert from "node:assert/strict";
import { Client, cfg, clean, owner, start, stop } from "./fixture.mjs";

function find(response, seq) {
  const m = response.messages.find((entry) => entry.seq === seq);
  assert(m, "Message not found: " + seq);
  return m;
}
function privatePoll(m) {
  assert(m.anonymous && !("votes" in m) && !("voters" in m));
}

try {
  await start();
  const a = await new Client().join("Кирилл", "kirill");
  const b = await new Client().join("Евгения", "evgenia");
  const { id: room } = await a.api("chat", { ids: [b.uid] });
  const snippet = "  Пора\nзапускать  ";
  const long = "🚀".repeat(500);
  const text = "Обсудим?" + snippet + long + "!";
  const { seq } = await a.send(text, room);
  const target = { room, seq };
  const reject = (extra, status = 400) =>
    b.api(
      "send",
      { room, cid: crypto.randomUUID(), text: "Ответ", ...extra },
      status,
    );
  const basic = await b.send("Старый ответ", room, { reply: seq });
  const quoted = await b.send("Фрагмент", room, {
    reply: seq,
    quoteText: snippet,
  });
  const max = await b.send("Длинная цитата", room, {
    reply: seq,
    quoteText: long,
  });
  const initial = await a.sync();
  assert.equal(find(initial, seq).comments, 0);
  assert.equal(
    find(initial, basic.seq).quote,
    Array.from(text).slice(0, 180).join(""),
  );
  assert.equal(find(initial, quoted.seq).quote, snippet);
  assert.equal(find(initial, quoted.seq).thread, undefined);
  assert.equal(find(initial, max.seq).quote, long);
  await reject({ quoteText: snippet });
  for (const quoteText of [
    "",
    " ",
    null,
    1,
    "пора",
    "Пора запускать",
    long + "!",
  ]) {
    await reject({ reply: seq, quoteText });
  }
  console.log(
    "PASS ordinary replies, exact Unicode excerpts, limits and forged quotation rejection",
  );

  const payload = {
    room,
    thread: seq,
    reply: seq,
    quoteText: snippet,
    cid: crypto.randomUUID(),
    text: "Уточняю время",
  };
  const { seq: first } = await b.api("send", payload);
  assert.equal((await b.api("send", payload)).seq, first);
  const delta = await a.sync(initial.cursor);
  assert.equal(find(delta, seq).comments, 1);
  assert.equal(find(delta, first).thread, seq);
  assert.equal(find(delta, first).author, a.uid);
  assert.equal(find(delta, first).quote, snippet);
  await b.api("edit", { room, seq: first, text: "Я уточняю время" });
  const edited = await a.sync(delta.cursor);
  assert.equal(find(edited, first).thread, seq);
  assert.equal(find(edited, seq).contextOnly, undefined);
  assert.equal(find(edited, seq).comments, 1);
  const second = await a.send("Уже готово", room, {
    thread: seq,
    reply: first,
    quoteText: "время",
  });
  const thread = await b.api("thread", target);
  assert.equal(thread.root.comments, 2);
  assert.deepEqual(
    thread.messages.map((m) => m.seq),
    [second.seq, first],
  );
  assert.equal(thread.messages[0].quote, "время");
  assert.equal(thread.messages[0].author, b.uid);
  assert.equal(
    find(await a.api("search", { room, query: "УЖЕ ГОТОВО" }), second.seq)
      .thread,
    seq,
  );
  await reject({ thread: first });
  await reject({ thread: seq, reply: basic.seq });
  for (const value of [0, -1, null, true, String(seq), seq + 0.25]) {
    await reject({ thread: value });
    await b.api("thread", { room, seq: value }, 400);
  }
  await b.api("thread", { room, seq: first }, 400);
  await b.api("thread", { ...target, before: -1 }, 400);
  await owner.api("thread", target, 403);
  await owner.api("thread", { room: "general", seq }, 404);
  await reject({ room: "general", thread: seq }, 404);
  await reject({ room: "general", reply: first, quoteText: "время" });
  assert(!(await owner.sync()).messages.some((m) => m.room === room));
  const { seq: saved } = await b.api("save", {
    room: b.uid,
    cid: crypto.randomUUID(),
    seq: first,
  });
  const copy = find(await b.sync(), saved);
  assert(!copy.thread && !copy.comments);
  await reject({ room: b.uid, thread: saved }, 403);
  await b.api("thread", { room: b.uid, seq: saved }, 403);
  const { id: group } = await a.api("chat", {
    ids: [b.uid],
    title: "Обсуждения",
  });
  const topic = await a.send("Тема", group);
  await b.send("Ответ", group, { thread: topic.seq });
  await a.api("member", { room: group, id: b.uid, role: "remove" });
  await b.api("thread", { room: group, seq: topic.seq }, 403);
  await reject({ room: group, thread: topic.seq }, 403);
  console.log(
    "PASS thread counts, idempotence, nested replies, search, room isolation and membership revocation",
  );

  await a.api("delete", target);
  const removed = await b.api("thread", target);
  assert(
    removed.root.deleted && !removed.root.text && removed.root.comments === 2,
  );
  await reject({ thread: seq }, 410);
  await reject({ reply: seq, quoteText: snippet }, 410);
  await b.api("delete", { room, seq: first });
  const remaining = await b.api("thread", target);
  assert.equal(remaining.root.comments, 1);
  assert.deepEqual(
    remaining.messages.map((m) => m.seq),
    [second.seq],
  );
  await a.api("delete", { room, seq: second.seq });
  assert.equal((await b.api("thread", target)).root.comments, 0);
  console.log(
    "PASS deleted roots retain other authors' comments while refusing new posts",
  );

  const poll = { anonymous: true, options: ["Да", "Нет"] };
  const { seq: root } = await a.send("Опрос по теме", room, poll);
  await b.api("vote", { room, seq: root, index: 1 });
  const expected = [root];
  for (let i = 0; i < 65; i++)
    expected.push((await b.send("В основном чате " + i, room)).seq);
  const { cursor } = await a.sync();
  const { seq: sub } = await b.send("Опрос в ветке", room, {
    thread: root,
    ...poll,
  });
  await a.api("vote", { room, seq: sub, index: 0 });
  expected.push(sub);
  const changed = await a.sync(cursor);
  assert(find(changed, root).contextOnly);
  privatePoll(find(changed, root));
  const early = await b.api("thread", { room, seq: root });
  privatePoll(early.root);
  privatePoll(find(early, sub));
  assert.deepEqual(early.root.myVotes, [1]);
  assert.deepEqual(find(early, sub).myVotes, []);
  for (let i = 0; i < 106; i++)
    expected.push(
      (await b.send("Комментарий " + i, room, { thread: root })).seq,
    );
  const full = await a.sync();
  assert(find(full, root).contextOnly);
  assert.equal(find(full, root).comments, 107);
  await b.api("edit", {
    room,
    seq: expected.at(-106),
    text: "Важное дополнение",
  });
  const oldUpdate = await a.sync(full.cursor);
  assert(find(oldUpdate, root).contextOnly);
  assert(find(oldUpdate, expected.at(-106)).contextOnly);
  privatePoll(find(oldUpdate, root));
  const all = [];
  let page = full.messages.filter((m) => m.room === room);
  while (page.length) {
    if (page.some((m) => m.thread === root))
      privatePoll(find({ messages: page }, root));
    const regular = page.filter((m) => !m.contextOnly);
    assert(regular.length > 0 && regular.length <= 60);
    all.push(...regular.map((m) => m.seq));
    page = (await a.api("history", { room, before: regular.at(-1).seq }))
      .messages;
  }
  assert.deepEqual(all.filter((n) => n >= root).reverse(), expected);
  const part = await b.api("thread", { room, seq: root });
  assert.equal(part.messages.length, 100);
  const rest = await b.api("thread", {
    room,
    seq: root,
    before: part.messages.at(-1).seq,
  });
  assert.deepEqual(
    [...part.messages, ...rest.messages].map((m) => m.seq),
    expected.slice(-107).reverse(),
  );
  const last = expected.at(-1);
  await b.api("delete", { room, seq: last });
  const changes = await a.sync(full.cursor);
  assert.equal(find(changes, root).comments, 106);
  assert(find(changes, last).deleted && find(changes, last).thread === root);
  await stop();
  await start({ ...cfg, create: false });
  const restored = await b.api("thread", { room, seq: root });
  assert.equal(restored.root.comments, 106);
  assert(!restored.messages.some((m) => m.seq === last));
  console.log(
    "PASS 107 comments, two thread pages, complete room history, context roots, poll privacy, incremental deletion and restart",
  );
} finally {
  await clean();
}
