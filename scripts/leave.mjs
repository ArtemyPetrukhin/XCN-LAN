import assert from "node:assert/strict";
import { Client, start, owner, clean, cfg, stop } from "./fixture.mjs";

const group = async (who, id) =>
  (await who.sync()).rooms.find((r) => r.id === id);
const leave = (who, room, rosterVersion, successor, code = 200) =>
  who.api("leaveGroup", { room, rosterVersion, successor }, code);
const access = (who, room, person, role) =>
  who.api("member", { room, id: person.uid, role });
try {
  await start();
  const a = await new Client().join("Катя", "katya");
  const linked = await new Client().join("", "katya", true, a);
  const b = await new Client().join("Виктор", "viktor");
  const d = await new Client().join("Игорь", "igor");
  const c = await new Client().join("Мария", "mary");
  const id = (await a.api("chat", { title: "Гуляем", ids: [b.uid, d.uid] })).id;
  const direct = (await a.api("chat", { ids: [b.uid] })).id;
  await a.api("roomPin", { room: id, mode: "pin" });
  const revision = async (who = a) => (await group(who, id)).rosterVersion;
  const initial = await revision();
  assert(Number.isSafeInteger(initial));
  assert.equal((await a.sync()).leaveAPI, 1);
  for (const room of ["general", direct, a.uid]) {
    assert.equal((await group(a, room)).rosterVersion, undefined);
    await leave(a, room, 0, undefined, 403);
  }
  await leave(c, id, initial, undefined, 403);
  await leave(owner, id, initial, undefined, 403);
  for (const ver of [
    null,
    undefined,
    {},
    [],
    false,
    1.1,
    -1,
    String(initial),
  ]) {
    await leave(a, id, ver, b.uid, 400);
  }
  await leave(a, id, initial, "", 400);
  await leave(a, id, initial, a.uid, 400);
  await leave(a, id, initial, c.uid, 409);
  await leave(a, id, initial, {}, 400);
  await leave(d, id, initial, b.uid, 403);
  assert.equal(await revision(), initial);
  const file = await a.upload(id, "карта.txt", "пойдём пешком");
  const sent = await a.send("Прогулка", id, { file });
  await b.send("Приду", id, { thread: sent.seq });
  await b.api("ack", { room: id, seq: sent.seq, read: true });
  await b.api("mute", { room: id, value: true });
  assert.equal(await revision(), initial);
  console.log(
    "PASS only groups, only self, no outside successors, ordinary messages do not invalidate leave",
  );
  await access(a, id, c, "member");
  const next = await revision();
  assert(next > initial);
  await access(a, id, c, "member");
  assert.equal(await revision(), next);
  await access(a, id, c, "admin");
  assert((await revision()) > next);
  await access(a, id, c, "member");
  await access(a, id, c, "remove");
  await leave(a, id, initial, b.uid, 409);
  const third = await revision();
  assert(third > next);
  await leave(d, id, third);
  assert(!(await group(d, id)));
  await access(a, id, d, "member");
  await leave(d, id, third, undefined, 409);
  assert(await group(d, id));
  await stop();
  await start({ ...cfg, create: false });
  const fourth = await revision();
  assert(fourth > third);
  await leave(a, id, third, b.uid, 409);
  assert.equal((await group(b, id)).role, "member");
  console.log(
    "PASS generation across roles, remove/rejoin, restart and unchanged member retry",
  );
  await leave(linked, id, fourth, b.uid);
  assert.equal((await group(b, id)).role, "admin");
  assert.equal((await group(d, id)).role, "member");
  assert(!(await group(a, id)));
  assert(!(await group(linked, id)));
  for (const session of [a, linked]) {
    await leave(session, id, fourth, b.uid, 403);
    await session.api("history", { room: id }, 403);
    await session.api("member", { room: id, id: c.uid, role: "member" }, 403);
    assert.equal((await session.file(file)).status, 403);
  }
  assert.equal(await (await b.file(file)).text(), "пойдём пешком");
  assert((await b.sync()).messages.find((m) => m.seq === sent.seq));
  await access(b, id, a, "member");
  await leave(linked, id, fourth, b.uid, 409);
  const returned = await group(a, id);
  assert.equal(returned.role, "member");
  assert.equal(returned.pinRank, 0);
  assert.equal(await (await a.file(file)).text(), "пойдём пешком");
  console.log(
    "PASS transfer plus leave removes access on linked devices, retained history, file and safe rejoin",
  );
  await access(b, id, d, "admin");
  const both = await revision(b);
  await leave(b, id, both, a.uid, 403);
  // Both admins confirm concurrently. One must see the new role snapshot.
  const results = await Promise.all(
    [b, d].map(async (who) => {
      try {
        await leave(who, id, both);
        return true;
      } catch (e) {
        if (e.actual === 409) return false;
        throw e;
      }
    }),
  );
  assert.equal(results.filter(Boolean).length, 1);
  const remaining = results[0] ? d : b;
  assert.equal((await group(remaining, id)).role, "admin");
  await leave(remaining, id, await revision(remaining), undefined, 400);
  await leave(a, id, await revision(a));
  assert.equal((await group(remaining, id)).people.length, 1);
  await leave(remaining, id, await revision(remaining), undefined, 409);
  assert.equal((await group(remaining, id)).role, "admin");
  await access(remaining, id, a, "member");
  assert(await group(a, id));
  console.log(
    "PASS simultaneous exits cannot orphan a group, final member still has history and can invite",
  );
} finally {
  await clean();
}
