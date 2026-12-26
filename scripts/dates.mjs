import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { Client, owner, start, clean, dir } from "./fixture.mjs";
const sql = (...statements) =>
  execFileSync("sqlite3", [dir + "/space.db", ".timeout 5000", ...statements], {
    encoding: "utf8",
  }).trim();
const seconds = (time) => Date.parse(time) / 1000;
try {
  await start();
  assert.equal((await owner.sync()).calendarAPI, 1);
  const member = await new Client().join("Поля", "polya");
  const other = await new Client().join("Миша", "misha");
  const { id: room } = await owner.api("chat", {
    title: "Поход",
    ids: [member.uid, other.uid],
  });
  const zone = [
    "2026-03-27T23:00:00Z",
    "2026-03-28T23:00:00Z",
    "2026-03-29T22:00:00Z",
    "2026-03-30T22:00:00Z",
  ].map(seconds);
  const dateRange = zone.slice(1, 3);
  const calendar = (params = {}, user = member, code = 200) =>
    user.api("calendar", { room, dateRange: zone, ...params }, code);
  const page = (params = {}, user = member, code = 200) =>
    user.api("search", { room, dateRange, ...params }, code);
  const hits = async (params, user) =>
    (await page(params, user)).messages.map((x) => x.seq);
  const stamp = (seq, at) =>
    sql(
      "update messages set body=json_set(body,'$.time','" +
        at +
        "') where seq=" +
        seq,
    );
  const send = async (at, text, extra = {}, by = owner) => {
    const { seq } = await by.send(text, room, extra);
    stamp(seq, at);
    return seq;
  };
  const before = await send("2026-03-28T22:59:59.999999999Z", "ДО · Лагерь");
  const startSeq = await send(
    "2026-03-28T23:00:00Z",
    "Лагерь @polya https://example.org",
  );
  const note = await send(
    "2026-03-28T23:00:00.1Z",
    "Лагерь на берегу",
    { thread: startSeq },
    member,
  );
  const poll = await send("2026-03-29T00:10:00Z", "Во сколько?", {
    options: ["Засветло", "Затемно"],
    anonymous: true,
  });
  const last = await send(
    "2026-03-29T21:59:59.999999999Z",
    "Лагерь с палатками",
    { tasks: ["Термос", "Кружки"] },
  );
  const after = await send("2026-03-29T22:00:00Z", "ПОСЛЕ · Лагерь");
  await owner.api("pin", { room, seq: note });
  const result = await calendar();
  assert.deepEqual(result, {
    days: [
      { count: 1, first: before },
      { count: 4, first: startSeq },
      { count: 1, first: after },
    ],
  });
  assert.deepEqual(await hits(), [last, poll, note, startSeq]);
  assert.deepEqual(await hits({ before: note }), [startSeq]);
  assert.deepEqual(await hits({ dateRange: zone.slice(2) }), [after]);
  assert.deepEqual(
    (
      await member.api("searchAll", { dateRange, query: "лагерь" })
    ).messages.map((hit) => hit.seq),
    [last, note, startSeq],
  );
  for (const [params, expected] of [
    [{ author: member.uid }, [note]],
    [{ thread: startSeq }, [note]],
    [{ filter: "comments" }, [note]],
    [{ filter: "pinned" }, [note]],
    [{ filter: "mentioned" }, [startSeq]],
    [{ filter: "links", query: "example" }, [startSeq]],
    [{ filter: "polls", query: "ЗАСВЕТЛО" }, [poll]],
    [{ filter: "tasks", query: "ермос" }, [last]],
    [{ filter: "files" }, []],
    [{ filter: "media" }, []],
    [{ filter: "audio" }, []],
    [{ query: "лагЕРЬ", author: owner.uid }, [last, startSeq]],
  ]) {
    assert.deepEqual(await hits(params), expected);
    assert.deepEqual((await calendar(params)).days[1], {
      count: expected.length,
      first: expected.at(-1) ?? 0,
    });
  }
  const copy = (
    await member.api("save", {
      room: member.uid,
      seq: note,
      cid: crypto.randomUUID(),
      collection: "На природе",
    })
  ).seq;
  stamp(copy, "2026-03-28T23:00:00Z");
  const collection = {
    room: member.uid,
    collection: "На природе",
    author: member.uid,
  };
  assert.deepEqual(await hits(collection), [copy]);
  assert.equal((await calendar(collection)).days[1].count, 1);
  await calendar(collection, owner, 403);
  await calendar({ room: owner.uid }, member, 403);
  const unseen = (await member.sync()).rooms.find(
    (item) => item.id === room,
  ).unread;
  assert(unseen > 0);
  await calendar();
  assert.equal(
    (await member.sync()).rooms.find((item) => item.id === room).unread,
    unseen,
  );
  await owner.api("delete", { room, seq: startSeq });
  assert.deepEqual((await calendar()).days[1], { count: 3, first: note });
  assert.deepEqual(await hits({ thread: startSeq }), [note]);
  console.log(
    "PASS 23-hour day, fractional midnight, matching search and counts, thread, author, poll, task, mention, saved collection, deletion and unread",
  );
  const wide = ["2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z"].map(seconds);
  const a = await send("2026-10-25T00:30:00Z", "Повторяющийся час");
  const b = await send("2026-10-25T01:30:00Z", "Повторяющийся час");
  const late = await send("2026-10-25T22:59:59.91Z", "Местная полночь");
  assert.deepEqual((await calendar({ dateRange: wide })).days, [
    { count: 3, first: a },
  ]);
  assert.deepEqual(await hits({ dateRange: wide }), [late, b, a]);
  for (const bad of [
    null,
    [],
    true,
    "today",
    [1],
    [3, 2],
    [1, 1],
    [1, 2.1],
    [5, 1e15],
    [0, "5"],
    [-1, 0],
  ]) {
    await page({ dateRange: bad }, member, 400);
    await calendar({ dateRange: bad }, member, 400);
  }
  await member.api("calendar", { room }, 400);
  await calendar({ before: b }, member, 400);
  await page({ dateRange: zone }, member, 400);
  await calendar(
    { dateRange: Array.from({ length: 44 }, (_, i) => i * 86400) },
    member,
    400,
  );
  assert.equal(
    (
      await calendar({
        dateRange: Array.from({ length: 43 }, (_, i) => i * 86400),
      })
    ).days.length,
    42,
  );
  await calendar({ dateRange: [1, 86400 * 3] }, member, 400);
  await calendar({ filter: "bogus" }, member, 400);
  console.log(
    "PASS 25-hour day, repeated local hour, empty six-week grid and bad bounds",
  );
  const heavy = 35000;
  sql(
    "WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k+1 FROM n WHERE k<" +
      heavy +
      ") INSERT INTO messages(room,uid,cid,rev,body) SELECT '" +
      room +
      "','" +
      owner.uid +
      "','day-'||k,1,json_object('time','2026-08-12T06:00:00Z','text','Готовимся к поезду '||k) FROM n",
  );
  const busy = ["2026-08-12T00:00:00Z", "2026-08-13T00:00:00Z"].map(seconds);
  const first = Number(
    sql(
      "select min(seq) from messages where room='" +
        room +
        "' and cid like 'day-%'",
    ),
  );
  const when = performance.now();
  const month = await calendar({ dateRange: busy });
  assert.deepEqual(month, { days: [{ count: heavy, first }] });
  assert(JSON.stringify(month).length < 100);
  console.log(
    "PASS",
    heavy,
    "messages in a day,",
    Math.round(performance.now() - when),
    "ms,",
    JSON.stringify(month).length,
    "response bytes",
  );
  const top = await page({ dateRange: busy });
  assert(top.more);
  assert.equal(top.messages.length, 100);
  const next = await hits({ dateRange: busy, before: top.messages.at(-1).seq });
  assert.equal(next.length, 100);
  assert.equal(next[0], top.messages.at(-1).seq - 1);
  let finished = false;
  const inFlight = calendar(
    { dateRange: busy, query: "свадьба" },
    member,
    403,
  ).finally(() => {
    finished = true;
  });
  await pause(7);
  await owner.api("member", { room, id: member.uid, role: "remove" });
  const concurrent = !finished;
  await inFlight;
  assert(concurrent);
  await calendar({}, member, 403);
  await page({}, member, 403);
  console.log(
    "PASS date pagination, concurrent membership revocation and restricted re-open",
  );
} finally {
  await clean();
}
