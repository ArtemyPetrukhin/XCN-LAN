import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { Client, clean, dir, owner, start, url } from "./fixture.mjs";

try {
  await start();
  const peer = await new Client().join("Илья", "ilya");
  const third = await new Client().join("Анна", "anna");
  const { id: room } = await owner.api("chat", {
    title: "Суббота",
    ids: [peer.uid, third.uid],
  });
  assert.equal((await peer.sync()).searchAPI, 1);
  const search = (params = {}, user = peer, code = 200) =>
    user.api("search", { room, ...params }, code);
  const hits = async (params, user) =>
    (await search(params, user)).messages.map((m) => m.seq);
  const { seq: thread } = await owner.send("План на июнь", room);
  const { seq: comment } = await peer.send("Нашли причал № 4", room, {
    thread,
  });
  const query = "Причал";
  const ids = [comment];
  for (let i = 1; i < 100; i++)
    ids.push((await owner.send(query + " " + i, room)).seq);
  assert.equal((await search({ query })).more, false);
  const old = await search({ query, thread });
  assert.deepEqual(
    old.messages.map((m) => m.seq),
    [comment],
  );
  for (let i = 100; i <= 209; i++)
    ids.push((await owner.send(query + " " + i, room)).seq);
  const first = await search({ query: "ПРИЧАЛ" });
  assert.equal(first.messages.length, 100);
  assert(first.more);
  await owner.send("Свободный причал", room);
  const before = first.messages.at(-1).seq;
  const second = await search({ query, before });
  assert(second.more);
  const last = await search({ query, before: second.messages.at(-1).seq });
  assert.equal(last.more, false);
  assert.deepEqual(
    [...first.messages, ...second.messages, ...last.messages].map((m) => m.seq),
    ids.reverse(),
  );
  assert.deepEqual(await hits({ query, thread }), [comment]);
  assert.deepEqual(await hits({ query, author: peer.uid }), [comment]);
  assert.deepEqual(await hits({ filter: "comments" }), [comment]);
  assert.deepEqual(await hits({ thread, author: owner.uid }), []);
  console.log(
    "PASS 210 results over three pages, exact 100 boundary, stable cursor, author and thread before limit",
  );

  const { seq: tag } = await owner.send(
    "@ilya, вот карта HTTPS://example.org/pier",
    room,
  );
  const { seq: todo } = await peer.send("Взять с собой", room, {
    tasks: ["Тент", "Свисток"],
  });
  const { seq: ballot } = await owner.send("Где встречаемся?", room, {
    options: ["У лодки", "На мосту"],
    anonymous: true,
  });
  await third.api("vote", { room, seq: ballot, index: 1 });
  const choice = await search({ query: "НА МОСТУ", filter: "polls" });
  assert.equal(choice.messages[0].seq, ballot);
  assert.equal(choice.messages[0].totalVoters, 1);
  assert(!("votes" in choice.messages[0]) && !("voters" in choice.messages[0]));
  assert(!JSON.stringify(choice).includes(third.uid));
  assert.deepEqual(await hits({ filter: "links", query: "КАРТА" }), [tag]);
  assert.deepEqual(await hits({ filter: "mentioned" }), [tag]);
  assert.deepEqual(await hits({ filter: "mentioned" }, third), []);
  assert.deepEqual(await hits({ filter: "tasks", query: "Свисток" }), [todo]);
  await owner.api("pin", { room, seq: todo });
  assert.deepEqual(await hits({ filter: "pinned" }), [todo]);
  const doc = await owner.upload(room, "Маршрут.txt", Buffer.from("К воде"));
  const { seq: file } = await owner.send("", room, { file: doc });
  assert.deepEqual(await hits({ filter: "files", query: "маршрут.txt" }), [
    file,
  ]);
  assert.deepEqual(await hits({ filter: "media" }), []);
  assert.deepEqual(await hits({ filter: "audio" }), []);
  const saved = (
    await peer.api("save", {
      room: peer.uid,
      seq: tag,
      cid: crypto.randomUUID(),
      collection: "Маршруты",
    })
  ).seq;
  await peer.send("карта", peer.uid);
  assert.deepEqual(
    await hits({
      room: peer.uid,
      query: "карта",
      collection: "Маршруты",
      author: owner.uid,
    }),
    [saved],
  );
  assert.deepEqual(
    await hits({ room: peer.uid, query: "карта", collection: "Другое" }),
    [],
  );
  console.log(
    "PASS mentions, links, tasks, pins, file names, saved author, collection and anonymous poll options",
  );

  const other = await owner.send("Другой чат");
  for (const bad of [
    { thread: -1 },
    { thread: 0 },
    { thread: comment },
    { before: 0.2 },
    { before: "1" },
    { author: [] },
    { filter: "bogus" },
    { collection: "wrong" },
    { query: false },
  ])
    await search(bad, peer, 400);
  await search({ thread: other.seq }, peer, 404);
  await search({ room: owner.uid }, peer, 403);
  await owner.api("delete", { room, seq: thread });
  assert.deepEqual(await hits({ query, thread }), [comment]);
  await owner.api("member", { room, id: peer.uid, role: "remove" });
  await search({ before, query }, peer, 403);
  assert.deepEqual(await hits({ author: peer.uid, query }, owner), [comment]);
  await owner.api("delete", { room, seq: comment }, 403);
  await owner.api("member", { room, id: peer.uid, role: "member" });
  await peer.api("delete", { room, seq: comment });
  assert.deepEqual(await hits({ query, thread }, owner), []);
  console.log(
    "PASS validation, removed member, cross-room isolation and deleted messages",
  );

  // Populate the disposable fixture in one transaction. Put a unique hit
  // above the archive so the server sees it before scanning for a second one.
  execFileSync("sqlite3", [
    dir + "/space.db",
    ".timeout 5000",
    "WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k+1 FROM n WHERE k<30000) " +
      "INSERT INTO messages(room,uid,cid,rev,body) SELECT '" +
      room +
      "','" +
      owner.uid +
      "'," +
      "'search-fixture-'||k,2,json_object('time','2026-01-01T00:00:00Z'," +
      "'text','Старое сообщение с расписанием на лето '||k) FROM n",
  ]);
  const during = async (op, args, status, global = false) => {
    let finished = false;
    const pending = fetch(url + "/api/v1", {
      method: "POST",
      headers: peer.headers,
      body: JSON.stringify({
        ...(global ? { op: "searchAll" } : { op: "search", room }),
        query: "секретная репетиция",
      }),
    }).then(async (r) => {
      const page = await r.json();
      finished = true;
      return { page, status: r.status };
    });
    await pause(8);
    await owner.api(op, args);
    const overlapped = !finished;
    const result = await pending;
    assert(overlapped, "A large search blocked " + op);
    assert.equal(result.status, status);
    assert(!JSON.stringify(result.page).includes("секретная репетиция"));
    return result.page;
  };
  const sensitive = await owner.send("секретная репетиция на берегу", room);
  assert.deepEqual(
    (await during("delete", { room, seq: sensitive.seq }, 200)).messages,
    [],
  );
  await owner.send("секретная репетиция на мосту", room);
  await during("member", { room, id: peer.uid, role: "remove" }, 403);
  await owner.api("member", { room, id: peer.uid, role: "member" });
  const sanitized = await during(
    "member",
    { room, id: peer.uid, role: "remove" },
    200,
    true,
  );
  assert.deepEqual(
    sanitized.messages,
    [],
    "global search returned data after removal",
  );
  await owner.api("member", { room, id: peer.uid, role: "member" });
  await during("revoke", { id: peer.device }, 401);
  console.log(
    "PASS 30k concurrent scan, message deletion, membership removal and device revocation before reply",
  );
} finally {
  await clean();
}
