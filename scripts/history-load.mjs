import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { start, owner, Client, clean, dir } from "./fixture.mjs";

// Seed only the throwaway fixture. A long history of previously read messages
// should cost little on every socket event, including edits to old records.
const sql = (...statements) =>
  execFileSync("sqlite3", [dir + "/space.db", ".timeout 5000", ...statements], {
    encoding: "utf8",
  }).trim();

try {
  await start();
  await owner.sync();
  const reader = await new Client().join("Лиза", "liza");
  const room = "general";
  const { seq: root } = await owner.send("Летний фестиваль", room);
  const size = 60000;
  const inject = (comments) =>
    sql(
      "WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k+1 FROM n WHERE k<" +
        size +
        ")" +
        " INSERT INTO messages(room,uid,cid,rev,body)" +
        " SELECT 'general','" +
        owner.uid +
        "','history-" +
        Number(comments) +
        "-'||k,1," +
        " json_object('time','2026-01-01T00:00:00Z','text','Маршрут '||k" +
        (comments ? ",'thread'," + root : "") +
        ") FROM n",
      ...(comments
        ? [
            "UPDATE messages SET body=json_set(body,'$.comments'," +
              size +
              ") WHERE seq=" +
              root,
          ]
        : []),
      "SELECT max(seq) FROM messages",
    );
  const mark = (seq) => reader.api("ack", { room, seq, read: true });
  const roomIn = (snapshot) => snapshot.rooms.find((r) => r.id === room);
  const lastMain = Number(inject(false));
  await mark(lastMain);
  const lastComment = Number(inject(true));
  const full = await reader.sync();
  assert.equal(roomIn(full).unread, size);
  assert.equal(roomIn(full).discussions[root].first, lastMain + 1);
  await mark(lastComment);
  const quiet = await reader.sync(full.cursor);
  assert.equal(roomIn(quiet).unread, 0);
  assert.equal(roomIn(quiet).seen, lastMain);
  assert.equal(quiet.messages.length, 0);
  const { seq } = await owner.send("@liza, где встречаемся?", room, {
    thread: root,
  });
  const changed = await reader.sync(quiet.cursor);
  assert.equal(roomIn(changed).discussions[root].mention, seq);
  assert.equal(roomIn(changed).unread, 1);
  assert.deepEqual(
    changed.messages.map((m) => m.seq).sort((a, b) => a - b),
    [root, seq],
  );
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const t = performance.now();
    const current = await reader.sync(changed.cursor);
    samples.push(performance.now() - t);
    assert.equal(current.messages.length, 0);
    assert.equal(roomIn(current).unread, 1);
  }
  const median = samples.sort((a, b) => a - b)[3];
  console.log(
    "PASS 120,000 records, read ranges, mention and old root delta. Median idle sync",
    median.toFixed(2),
    "ms",
  );
} finally {
  await clean();
}
