import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { cfg, clean, Client, dir, owner, start, stop } from "./fixture.mjs";

function poll(response, seq) {
  const m = response.messages.find((item) => item.seq === seq);
  assert(m, "Missing poll " + seq);
  assert(!("votes" in m), "The raw ballot map must stay on the server");
  return m;
}

function anonymized(m, privateUid) {
  assert.equal(m.anonymous, true);
  assert(!("voters" in m));
  assert(!JSON.stringify(m).includes(privateUid));
}

const options = ["Пятница", "Суббота", "Воскресенье"];
const room = "general";
try {
  await start();
  const a = await new Client().join("Яна", "yana");
  const b = await new Client().join("Леонид", "leonid");

  // Both participants are peers in a private conversation.
  const { id: direct } = await a.api("chat", { ids: [b.uid] });
  assert.equal((await b.api("chat", { ids: [a.uid] })).id, direct);
  await a.api("chat", { ids: [a.uid] }, 400);
  const dm = (await a.sync()).rooms.find((r) => r.id === direct);
  assert.equal(dm.kind, "direct");
  assert.deepEqual(
    dm.people.map((user) => user.role),
    ["member", "member"],
  );
  await a.api("member", { room: direct, id: owner.uid, role: "member" }, 403);
  const { seq: dmSeq } = await b.send("День встречи?", direct, { options });
  const dmPoll = { room: direct, seq: dmSeq };
  await a.api("stopPoll", dmPoll, 403);
  await owner.api("vote", { ...dmPoll, index: 0 }, 403);
  await owner.api("history", { room: direct, before: dmSeq + 1 }, 403);
  await owner.api("search", { room: direct, query: "встречи" }, 403);
  await owner.api(
    "save",
    { room: owner.uid, cid: crypto.randomUUID(), seq: dmSeq },
    403,
  );
  assert(!(await owner.sync()).messages.some((m) => m.room === direct));
  await b.api("stopPoll", dmPoll);

  const { id: group } = await a.api("chat", {
    title: "Команда",
    ids: [b.uid, owner.uid],
  });
  const { seq: groupSeq } = await b.send("Обед?", group, { options });
  const groupPoll = { room: group, seq: groupSeq };
  await owner.api("stopPoll", groupPoll, 403);
  await a.api("member", { room: group, id: owner.uid, role: "remove" });
  await owner.api("vote", { ...groupPoll, index: 0 }, 403);
  await a.api("stopPoll", groupPoll);
  assert(poll(await b.sync(), groupSeq).closed);
  console.log(
    "PASS direct chat reuse and privacy, group membership and stop permissions",
  );

  for (const args of [
    { text: " " },
    { text: "Я".repeat(501) },
    { options: "wrong" },
    { options: ["один"] },
    { options: Array.from({ length: 13 }, (_, i) => String(i)) },
    { options: ["Да", " да "] },
    { options: [" ", "Нет"] },
    { options: [3, "Нет"] },
    { options: ["Я".repeat(201), "Нет"] },
    { anonymous: "true" },
    { multiple: 1 },
    { canChange: 0 },
    { expiresAt: "вчера" },
    { expiresAt: new Date(Date.now() - 1000).toISOString() },
  ]) {
    await owner.api(
      "send",
      { room, text: "Вопрос", cid: crypto.randomUUID(), options, ...args },
      400,
    );
  }
  const maxOptions = Array.from({ length: 12 }, (_, i) =>
    String(i + 1).padEnd(200, "Я"),
  );
  const maxPoll = await a.send("Я".repeat(500), room, { options: maxOptions });
  assert.deepEqual(poll(await b.sync(), maxPoll.seq).options, maxOptions);

  const { seq } = await owner.send("Когда встречаемся?", room, { options });
  const target = { room, seq };
  await owner.api("edit", { ...target, text: "Когда удобно?" });
  const before = await b.sync();
  const empty = poll(before, seq);
  assert.equal(empty.anonymous, false);
  assert.equal(empty.multiple, false);
  assert.equal(empty.canChange, true);
  assert.equal(empty.closed, false);
  assert.deepEqual(empty.voters, [[], [], []]);
  assert.deepEqual(empty.counts, [0, 0, 0]);
  assert.deepEqual(empty.myVotes, []);
  assert.equal(empty.totalVoters, 0);
  for (const args of [
    {},
    { index: null },
    { index: "0" },
    { index: -1 },
    { index: 3 },
    { index: 0.5 },
    { index: [1] },
    { indices: null },
    { indices: 0 },
    { indices: ["1"] },
    { indices: [1, 2] },
    { indices: [0], index: 0 },
  ]) {
    await a.api("vote", { ...target, ...args }, 400);
  }
  await Promise.all([
    a.api("vote", { ...target, index: 0 }),
    b.api("vote", { ...target, indices: [1] }),
  ]);
  const after = poll(await b.sync(before.cursor), seq);
  assert.equal(after.totalVoters, 2);
  assert.deepEqual(after.myVotes, [1]);
  assert.deepEqual(after.voters, [[a.uid], [b.uid], []]);
  assert.deepEqual(after.counts, [1, 1, 0]);
  await owner.api("edit", { ...target, text: "Подмена вопроса" }, 409);
  await a.api("vote", { ...target, indices: [2] });
  await b.api("vote", { ...target, indices: [] });
  const one = poll(await a.sync(), seq);
  assert.deepEqual(one.myVotes, [2]);
  assert.deepEqual(one.counts, [0, 0, 1]);
  assert.equal(one.totalVoters, 1);
  await owner.api("stopPoll", target);
  await a.api("vote", { ...target, indices: [] }, 409);
  const closed = poll(await b.sync(), seq);
  assert.equal(closed.closed, true);
  assert.deepEqual(closed.voters, [[], [], [a.uid]]);
  assert.deepEqual(closed.myVotes, []);
  console.log(
    "PASS option limits, public counts, concurrent votes, legacy index, change, withdrawal and manual close",
  );

  const { seq: multi } = await a.send("Когда вы свободны?", room, {
    options,
    multiple: true,
    canChange: false,
  });
  const multiPoll = { room, seq: multi };
  await b.api("vote", { ...multiPoll, indices: [1, 1] }, 400);
  await b.api("vote", { ...multiPoll, indices: [2, 3] }, 400);
  await b.api("vote", { ...multiPoll, indices: [2, 0] });
  await b.api("vote", { ...multiPoll, indices: [0, 2] });
  await b.api("vote", { ...multiPoll, indices: [1] }, 409);
  await b.api("vote", { ...multiPoll, indices: [] }, 409);
  const response = poll(await b.sync(), multi);
  assert.deepEqual(response.myVotes, [0, 2]);
  assert.deepEqual(response.counts, [1, 0, 1]);
  assert.equal(response.totalVoters, 1);
  assert.deepEqual(response.voters, [[b.uid], [], [b.uid]]);
  const { seq: saved } = await b.api("save", {
    room: b.uid,
    seq: multi,
    cid: crypto.randomUUID(),
  });
  await owner.api("vote", { ...multiPoll, index: 1 });
  const snapshot = poll(await b.sync(), saved);
  assert(snapshot.frozen && snapshot.closed);
  assert.equal(snapshot.original, multi);
  assert.equal(snapshot.source, room);
  assert.deepEqual(snapshot.myVotes, [0, 2]);
  assert.deepEqual(snapshot.voters, [[b.uid], [], [b.uid]]);
  assert.equal(snapshot.totalVoters, 1);
  await b.api("vote", { room: b.uid, seq: saved, indices: [] }, 409);
  await owner.api("stopPoll", multiPoll);
  console.log(
    "PASS single-submission multi-select, idempotent retries and frozen saved copies",
  );

  const { seq: secret } = await owner.send("Тайное голосование?", room, {
    options,
    anonymous: true,
    multiple: true,
  });
  const cursor = (await b.sync()).cursor;
  await a.api("vote", { room, seq: secret, indices: [1, 2] });
  assert.deepEqual(poll(await a.sync(), secret).myVotes, [1, 2]);
  for (const response of [
    await b.sync(cursor),
    await b.sync(),
    await b.api("history", { room, before: secret + 1 }),
    await b.api("search", { room, query: "тайное" }),
  ]) {
    const m = poll(response, secret);
    anonymized(m, a.uid);
    assert.deepEqual(m.myVotes, []);
    assert.deepEqual(m.counts, [0, 1, 1]);
    assert.equal(m.totalVoters, 1);
  }
  const { seq: copy } = await b.api("save", {
    room: b.uid,
    seq: secret,
    cid: crypto.randomUUID(),
  });
  anonymized(poll(await b.sync(), copy), a.uid);
  await owner.api("stopPoll", { room, seq: secret });
  anonymized(poll(await b.sync(), secret), a.uid);
  console.log(
    "PASS no anonymous voter identifiers in full or incremental sync, history, search, saved and closed polls",
  );

  const style = {
    density: "compact",
    background: "mist",
    bubbles: "solid",
    corners: 15,
    time: true,
  };
  await a.api("prefs", { key: "chatStyle", value: style });
  for (const value of [null, [], "compact", { data: "a".repeat(32769) }]) {
    await a.api("prefs", { key: "chatStyle", value }, 400);
  }
  for (const value of [23, 13]) await a.api("prefs", { key: "size", value });
  for (const value of [12, 24, 14.5, "13"])
    await a.api("prefs", { key: "size", value }, 400);

  // Simulate an old database in the disposable fixture only.
  const { seq: legacy } = await owner.send("Старый опрос?", room, { options });
  const { seq: timed } = await owner.send("Ответьте сегодня", room, {
    options,
    expiresAt: new Date(Date.now() + 1400).toISOString(),
  });
  const { seq: sooner } = await owner.send("Ответьте сейчас", room, {
    options,
    expiresAt: new Date(Date.now() + 500).toISOString(),
  });
  await a.api("vote", { room, seq: timed, index: 2 });
  const snap = await b.sync();
  assert.equal(poll(snap, timed).closed, false);
  await stop();
  execFileSync("sqlite3", [
    dir + "/space.db",
    "UPDATE messages SET body=json_set(json_remove(body,'$.anonymous','$.multiple','$.canChange','$.closed'),'$.votes',json_object('" +
      a.uid +
      "',1)) WHERE seq=" +
      legacy,
  ]);
  await start({ ...cfg, create: false });
  const restored = await a.sync();
  assert.deepEqual(restored.settings.chatStyle, style);
  assert.equal(restored.settings.size, 13);
  const old = poll(restored, legacy);
  anonymized(old, a.uid);
  assert.deepEqual(old.myVotes, [1]);
  assert.deepEqual(old.counts, [0, 1, 0]);
  assert.equal(old.canChange, true);
  await a.api("vote", { room, seq: legacy, index: 0 });
  const updated = poll(await b.sync(), legacy);
  anonymized(updated, a.uid);
  assert.deepEqual(updated.counts, [1, 0, 0]);
  await a.api("vote", { room, seq: legacy, indices: [] });
  const retracted = poll(await b.sync(), legacy);
  assert(retracted.started && retracted.totalVoters === 0);
  await owner.api(
    "edit",
    { room, seq: legacy, text: "Изменённый вопрос" },
    409,
  );
  console.log(
    "PASS legacy single-index poll stays anonymous across upgrades, chatStyle and size persistence",
  );

  const end = Date.now() + 4500;
  let delta;
  do {
    await pause(80);
    delta = await b.sync(snap.cursor);
  } while (
    !delta.messages.some((m) => m.seq === timed && m.closed) &&
    Date.now() < end
  );
  assert.equal(delta.full, false);
  assert(poll(delta, sooner).closed && poll(delta, timed).closed);
  assert.deepEqual(poll(delta, timed).counts, [0, 0, 1]);
  await b.api("vote", { room, seq: timed, index: 0 }, 409);
  console.log(
    "PASS ordered expiry and final states through incremental sync after server restart",
  );

  const ws = await b.connect();
  const { seq: live } = await a.send("Короткий опрос", room, {
    options,
    expiresAt: new Date(Date.now() + 750).toISOString(),
  });
  const liveStart = await b.sync();
  assert.equal(poll(liveStart, live).closed, false);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error("No expiry notification")),
      4000,
    );
    ws.on("message", async (data) => {
      if (JSON.parse(data).op !== "sync") return;
      try {
        const changes = await b.sync(liveStart.cursor);
        if (changes.messages.some((m) => m.seq === live && m.closed)) {
          clearTimeout(timeout);
          resolve();
        }
      } catch (e) {
        clearTimeout(timeout);
        reject(e);
      }
    });
  });
  ws.close();
  console.log("PASS deadline alone triggers WebSocket notification");
} finally {
  await clean();
}
