import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  start,
  owner,
  clean,
  Client,
  stop,
  url,
  cfg,
  dir,
} from "./fixture.mjs";

const photo = async (name) => {
  const response = await fetch(url + "/preview-wall-" + name + ".jpg");
  assert(response.ok);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  return (
    "data:image/jpeg;base64," +
    Buffer.from(await response.arrayBuffer()).toString("base64")
  );
};
const byID = (snapshot, client) =>
  snapshot.users.find((u) => u.id === client.uid);
const modern = (client, knownAvatars, cursor = 0) =>
  client.api("sync", { avatars: 1, knownAvatars, cursor });
const fresh = (client) => modern(client, {});
const set = (client, value, status = 200) =>
  client.api("prefs", { key: "avatar", value }, status);
const cache = (snapshot) =>
  Object.fromEntries(
    snapshot.users
      .filter((u) => u.avatar && u.avatarVersion)
      .map((u) => [u.id, u.avatarVersion]),
  );
const length = (s) => Buffer.byteLength(JSON.stringify(s));
try {
  await start();
  const [light, dark, other, stripe] = await Promise.all(
    ["chrome", "dune", "grove", "sumi"].map(photo),
  );
  const people = [owner];
  await owner.sync();
  for (let i = 1; i < 10; i++)
    people.push(await new Client().join("Участник " + i, "user_" + i));
  const a = people[1],
    b = people[2],
    linked = await new Client().join("", "user_1", true, a);
  for (const [i, member] of people.entries())
    await set(member, [light, dark, other, stripe][i % 4]);
  const legacy = await a.sync();
  assert.equal(legacy.settings.avatar, dark);
  assert.equal(byID(legacy, a).avatar, dark);
  assert.equal(byID(legacy, b).avatar, other);
  const initial = await fresh(a);
  assert.equal(initial.avatarAPI, 1);
  assert.equal(initial.users.filter((u) => u.avatar).length, 10);
  assert(!("avatar" in initial.settings));
  assert.equal(byID(initial, a).avatar, dark);
  assert.equal(byID(initial, b).avatar, other);
  const known = cache(initial);
  assert.equal(Object.keys(known).length, 10);
  assert.match(known[a.uid], /^[a-f0-9]{32}$/);
  assert.notEqual(known[a.uid], known[b.uid]);
  const legacyBytes = length(await a.sync(initial.cursor));
  let total = 0;
  for (let i = 0; i < 25; i++) {
    const next = await modern(a, known, initial.cursor);
    assert.deepEqual(
      next.users.map((u) => u.avatarVersion),
      initial.users.map((u) => u.avatarVersion),
    );
    assert(!JSON.stringify(next).includes("data:image/"));
    total += length(next);
  }
  assert(
    total / 25 < legacyBytes / 25,
    "avatar delta should cut large idle replies",
  );
  console.log(
    "PASS 10 profiles, no duplicated self portrait, 25 unchanged syncs",
    25 * legacyBytes,
    "→",
    total,
    "bytes",
  );
  const stale = await modern(a, { ...known, [a.uid]: known[b.uid] });
  assert.equal(byID(stale, a).avatar, dark);
  assert.equal(stale.users.filter((u) => u.avatar).length, 1);
  for (const data of [null, [], { [a.uid]: true }, { [a.uid]: {} }, 42]) {
    assert.equal(byID(await modern(a, data), a).avatar, dark);
  }
  await set(linked, light);
  const change = await modern(a, known, initial.cursor);
  assert.equal(byID(change, a).avatar, light);
  assert.notEqual(byID(change, a).avatarVersion, known[a.uid]);
  assert.equal(change.users.filter((u) => u.avatar).length, 1);
  assert.equal(byID(await fresh(b), a).avatar, light);
  const current = { ...known, ...cache(change) };
  const choose = (value, previousAvatar, code = 200) =>
    linked.api("prefs", { key: "avatar", value, previousAvatar }, code);
  await choose(stripe, known[a.uid], 409);
  await choose("", known[a.uid], 409);
  await choose(other, true, 400);
  assert.equal(byID(await fresh(a), a).avatar, light);
  const ack = await choose(stripe, current[a.uid]);
  assert.notEqual(ack.avatarVersion, current[a.uid]);
  assert.equal(
    (await choose(stripe, current[a.uid])).avatarVersion,
    ack.avatarVersion,
  );
  await choose("", current[a.uid], 409);
  await choose("", ack.avatarVersion);
  await choose("", ack.avatarVersion);
  await choose(light, ack.avatarVersion, 409);
  assert.equal((await choose(light, "")).avatarVersion, current[a.uid]);
  console.log(
    "PASS compare profile photo across devices, identical retry, stale change and stale removal",
  );
  await set(a, light);
  assert(!JSON.stringify(await modern(a, current)).includes("data:image/"));
  await a.api("profile", { name: "Новое имя" });
  const renamed = await modern(linked, current);
  assert.equal(byID(renamed, a).name, "Новое имя");
  assert(!byID(renamed, a).avatar);
  console.log(
    "PASS only changed image, rename, same photo, stale/missing/invalid cache, linked devices",
  );
  for (const invalid of [
    null,
    45,
    false,
    {},
    "bad data",
    "data:image/jpeg;base64,broken",
    light.slice(0, 2100),
    "data:image/jpeg;base64," + "A".repeat(165000),
    light.replace("jpeg", "png"),
  ]) {
    await set(a, invalid, 400);
  }
  assert.equal(byID(await fresh(a), a).avatar, light);
  await set(linked, "");
  const cleared = await modern(a, current);
  assert(!byID(cleared, a).avatarVersion);
  assert(!byID(cleared, a).avatar);
  assert(!("avatar" in (await a.sync()).settings));
  await set(linked, "");
  await stop();
  await start({ ...cfg, create: false });
  const restored = await modern(a, current);
  assert(!JSON.stringify(restored).includes("data:image/"));
  assert(!byID(restored, a).avatarVersion);
  assert.equal(byID(await fresh(a), b).avatar, other);
  console.log(
    "PASS reject invalid photos, remove and cold restart, unchanged cache across reconnect",
  );
  // Add only disposable profiles, through another SQLite connection, while
  // the helper still has the preceding roster in its in-memory index.
  const temporary = Array.from({ length: 191 }, () => crypto.randomUUID());
  const seed = [".timeout 5000", "BEGIN;"];
  for (const [i, id] of temporary.entries()) {
    seed.push(
      "INSERT INTO users SELECT '" +
        id +
        "','Команда " +
        i +
        "','bulk" +
        i +
        "',settings FROM users WHERE id='" +
        b.uid +
        "';",
      "INSERT INTO members(room,uid,role) VALUES('general','" +
        id +
        "','member');",
    );
  }
  seed.push("COMMIT;");
  const write = (input) =>
    execFileSync("sqlite3", [dir + "/space.db"], { input });
  write(seed.join("\n"));
  const full = await fresh(b);
  assert.equal(full.users.length, 201);
  const all = cache(full);
  assert.equal(Object.keys(all).length, 200);
  const times = [];
  for (let n = 0; n < 25; n++) {
    const start = performance.now();
    const reply = await modern(b, all, full.cursor);
    times.push(performance.now() - start);
    assert(!JSON.stringify(reply).includes("data:image/"));
    assert.equal(reply.users.length, 201);
    assert.equal(reply.users.filter((x) => x.avatarVersion).length, 200);
  }
  write("UPDATE users SET settings='{}' WHERE id='" + temporary[0] + "';");
  const delta = await modern(b, all, full.cursor);
  assert.equal(delta.users.filter((x) => x.avatarVersion).length, 199);
  assert(!delta.users.find((x) => x.id === temporary[0]).avatarVersion);
  console.log(
    "PASS 201 profiles, external removal, median sync (ms)",
    times.sort((a, b) => a - b)[12].toFixed(2),
  );
  // Simulate one newly connected phone which stops consuming a large first
  // snapshot. A different participant must be able to send before it resumes.
  const { request } = await import("node:http");
  const slow = await new Promise((resolve, reject) => {
    const req = request(
      url + "/api/v1",
      { method: "POST", headers: owner.headers },
      (res) => {
        res.pause();
        resolve(res);
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify({ op: "sync", avatars: 1, cursor: 0 }));
  });
  const complete = new Promise((resolve, reject) => {
    slow.on("end", resolve);
    slow.on("error", reject);
  });
  const started = performance.now();
  let released = false;
  const resume = setTimeout(() => {
    released = true;
    slow.resume();
  }, 1800);
  const response = await b.send("Пока загружаются фото");
  const elapsed = performance.now() - started;
  const delivered = await modern(a, all, delta.cursor);
  clearTimeout(resume);
  slow.resume();
  await complete;
  console.log(
    "slow first snapshot, peer send latency",
    elapsed.toFixed(1),
    "ms",
    released ? "after resume" : "while paused",
  );
  assert.equal(released, false, "A paused download blocked another sender");
  assert(
    delivered.messages.some((m) => m.seq === response.seq && m.uid === b.uid),
  );
  console.log(
    "PASS third device received a message before first snapshot resumed",
  );
} finally {
  await clean();
}
