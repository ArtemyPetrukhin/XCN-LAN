// Exercise an actual helper from the last distributed DMG. This fixture
// never opens a live space or a personal client cache.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  cfg,
  clean,
  dir,
  node,
  owner,
  Client,
  run,
  start,
  stop,
  url,
} from "./fixture.mjs";
const previous = process.env.XCN_PREVIOUS_SERVER;
const current = process.env.XCN_SERVER;
assert(
  previous && current && previous !== current,
  "set XCN_PREVIOUS_SERVER and XCN_SERVER",
);
async function switchTo(binary) {
  await stop();
  process.env.XCN_SERVER = binary;
  await start({ ...cfg, create: false });
}
try {
  process.env.XCN_SERVER = previous;
  await start();
  const original = node;
  const a = await new Client().join("Алёна", "alena");
  const b = await new Client().join("Валера", "valera");
  const device = a.device;
  const group = (await a.api("chat", { ids: [b.uid], title: "Свои" })).id;
  const groupFrom = async (user) =>
    (await user.sync()).rooms.find((item) => item.id === group);
  await b.api("mute", { room: "general", value: true });
  const first = await a.send("Первая встреча 📦");
  const seen = await b.send("Во сколько?", "general", { thread: first.seq });
  await a.api("ack", { room: "general", seq: seen.seq, read: true });
  await a.api("prefs", { key: "folders", value: [{ title: "Клуб" }] });
  const savedRoom = (state) => state.rooms.find((room) => room.id === a.uid);
  await a.api("prefs", { key: "collections", value: ["Идеи", "Билеты"] });
  assert.equal(savedRoom(await a.sync()).collectionKeys, undefined);
  const legacy = await a.upload("general", "первая.txt", "первая версия");
  const fileEntry = await a.send("Документ", "general", { file: legacy });
  const unposted = await a.upload("general", "вторая.txt", "из очереди");
  await owner.api("pin", { room: "general", seq: first.seq });
  const backup = dir + "/before";
  assert((await run({ dir, to: backup })).ok);
  await switchTo(current);
  const upgraded = await a.sync();
  assert.equal(node, original);
  assert.equal(upgraded.device, device);
  assert.equal(upgraded.deviceAPI, 1);
  assert.equal(upgraded.deliveryAPI, 1);
  const alias = "Личный ноутбук";
  await a.api("deviceName", { id: device, name: alias, previous: "" });
  assert.equal((await a.sync()).devices[0].alias, alias);
  assert.equal(upgraded.uploadAPI, 1);
  assert.equal(upgraded.settings.folders[0].title, "Клуб");
  const firstKeys = savedRoom(upgraded).collectionKeys;
  assert.match(firstKeys["Идеи"], /^[a-f0-9]{32}$/);
  assert.notEqual(firstKeys["Идеи"], firstKeys["Билеты"]);
  assert.equal(upgraded.messages.find((m) => m.seq === first.seq).comments, 1);
  const baseline = upgraded.rooms.find((r) => r.id === "general");
  assert.equal(baseline.alerts, "all");
  assert.equal(upgraded.roomPinAPI, 1);
  assert.equal(upgraded.messagePinAPI, 1);
  assert.deepEqual(baseline.messagePin, {
    seq: first.seq,
    thread: 0,
    preview: "Первая встреча 📦",
    count: 1,
  });
  assert.equal(upgraded.laterAPI, 1);
  const firstMark = await a.api("later", {
    room: "general",
    seq: seen.seq,
    version: "",
  });
  assert.equal(upgraded.groupAPI, 1);
  assert.equal(upgraded.leaveAPI, 1);
  const rosterBefore = (await groupFrom(a)).rosterVersion;
  assert.equal(rosterBefore, 0);
  assert.equal((await groupFrom(a)).title, "Свои");
  await a.api("groupProfile", {
    room: group,
    title: "Киноклуб",
    tone: "violet",
    symbol: "🎬",
    about: "Смотрим вместе",
    base: 0,
  });
  assert.equal(baseline.pinRank, 0);
  await a.api("roomPin", { room: "general", mode: "pin" });
  assert.equal(
    (await b.sync()).rooms.find((r) => r.id === "general").alerts,
    "off",
  );
  await a.api("alerts", { room: "general", mode: "important" });
  assert.equal(
    baseline.unread,
    0,
    "migration resurrected an already read comment",
  );
  assert.equal(baseline.discussions[0].seen, seen.seq);
  const later = await b.send("В субботу, @alena?", "general", {
    thread: first.seq,
  });
  const main = await b.send("Составляем план");
  await a.api("ack", { room: "general", seq: main.seq, read: true });
  const updated = (await a.sync()).rooms.find((r) => r.id === "general");
  assert.equal(updated.discussions[first.seq].first, later.seq);
  assert.equal(updated.mentions, 1);
  assert.equal(updated.unread, 1);
  assert.equal(await (await b.file(legacy)).text(), "первая версия");
  assert.equal((await b.file(unposted)).status, 403);
  await a.send("Из очереди", "general", { file: unposted });
  assert.equal(await (await b.file(unposted)).text(), "из очереди");
  console.log(
    "PASS upgrade preserves identity, linked sessions, threads, folders and queued files",
  );
  const ticket = crypto.randomUUID();
  const uploaded = await fetch(
    url + "/api/v1/upload?room=general&name=photo.txt",
    {
      method: "POST",
      headers: { ...a.headers, "X-XCN-Upload": ticket },
      body: "клуб",
    },
  );
  assert.equal(uploaded.status, 200);
  const { file } = await uploaded.json();
  const sample = async (name) => {
    const response = await fetch(url + "/preview-wall-" + name + ".jpg");
    assert(response.ok);
    return (
      "data:image/jpeg;base64," +
      Buffer.from(await response.arrayBuffer()).toString("base64")
    );
  };
  const [one, two] = await Promise.all([sample("dune"), sample("chrome")]);
  const portrait = async (revision = "") =>
    (
      await b.api("sync", {
        avatars: 1,
        knownAvatars: { [a.uid]: revision },
      })
    ).users.find((user) => user.id === a.uid);
  const savedPhoto = await a.api("prefs", { key: "avatar", value: one });
  assert.equal((await portrait(savedPhoto.avatarVersion)).avatar, undefined);
  assert.equal(upgraded.forwardAPI, 1);
  const ids = [first.seq, seen.seq, fileEntry.seq];
  const transfer = {
    ids,
    room: group,
    rosterVersion: rosterBefore,
    cid: crypto.randomUUID(),
    stamp: (await a.api("forwardPreview", { ids })).stamp,
  };
  const forwarded = await a.api("forward", transfer);
  const copied = async (seq) =>
    (await b.sync()).messages.find((m) => m.seq === seq);
  const fileHandle = (await copied(forwarded.seq + 2)).file;
  assert(fileHandle);
  assert.notEqual(fileHandle, legacy);
  assert.equal((await copied(forwarded.seq + 1)).forwardAuthor, b.uid);
  await b.api("later", { room: group, seq: forwarded.seq, version: "" });
  const temporary = await a.send("Удалят в 1.3", group);
  const oldMark = await a.api("later", {
    room: group,
    seq: temporary.seq,
    version: "",
  });
  await a.api("pin", { room: group, seq: temporary.seq, value: true });
  assert.equal((await groupFrom(b)).messagePin.seq, temporary.seq);
  const plan = {
    mode: "create",
    room: group,
    cid: crypto.randomUUID(),
    sendAt: Math.floor(Date.now() / 1000) + 1800,
    text: "Собираемся у входа",
    reply: temporary.seq,
  };
  const planned = await a.api("schedule", plan);
  const leaving = { ...plan, cid: crypto.randomUUID(), reply: undefined };
  await b.api("schedule", leaving);
  await switchTo(previous);
  assert.equal((await a.sync()).scheduleAPI, undefined);
  assert.equal((await copied(temporary.seq)).pin, true);
  assert.equal(await (await b.file(fileHandle)).text(), "первая версия");
  assert.equal((await copied(forwarded.seq + 1)).text, "Во сколько?");
  // An old editor does not understand that a forwarded copy is immutable.
  await a.api("edit", {
    room: group,
    seq: forwarded.seq + 1,
    text: "Изменено в 1.3",
  });
  assert.equal((await portrait(savedPhoto.avatarVersion)).avatar, one);
  assert.equal((await a.sync()).settings.avatar, one);
  await a.api("prefs", { key: "avatar", value: two });
  assert.equal((await a.sync()).device, device);
  assert(!JSON.stringify((await owner.sync()).devices).includes(alias));
  const legacyRoom = (await a.sync()).rooms.find((r) => r.id === "general");
  assert(legacyRoom.mute);
  assert.equal(legacyRoom.alerts, undefined);
  assert.equal(legacyRoom.pinRank, undefined);
  await a.api("prefs", { key: "collections", value: ["Идеи"] });
  await a.api("prefs", { key: "collections", value: ["Билеты", "Идеи"] });
  assert.equal(legacyRoom.later, undefined);
  await a.api("delete", { room: group, seq: temporary.seq });
  assert.equal((await groupFrom(b)).title, "Киноклуб");
  assert.equal((await groupFrom(b)).symbol, undefined);
  assert.equal((await groupFrom(a)).rosterVersion, undefined);
  for (const role of ["remove", "member"]) {
    await a.api("member", { room: group, id: b.uid, role });
  }
  await a.api("chat", { title: "Ранее", ids: [b.uid] });
  await b.api("mute", { room: "general", value: false });
  assert.equal(
    (await a.sync()).rooms.find((r) => r.id === "general").seen,
    main.seq,
  );
  assert.equal(await (await b.file(legacy)).text(), "первая версия");
  const sent = await a.send("От предыдущего клиента", "general", { file });
  await a.api("delete", { room: "general", seq: sent.seq });
  await owner.send("До обновления");
  await switchTo(current);
  const lost = await b.api("schedule", leaving);
  assert.equal(lost.state, "canceled");
  const pending = await a.api("schedule", { mode: "list", room: group });
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].reason, "source");
  assert.notEqual(pending.items[0].version, planned.version);
  await a.api("schedule", {
    mode: "cancel",
    room: group,
    cid: plan.cid,
    version: pending.items[0].version,
  });
  console.log(
    "PASS legacy helper cancels on departure and pauses a reply to a deleted post",
  );
  assert.equal((await a.api("forward", transfer)).seq, forwarded.seq);
  assert.equal(await (await b.file(fileHandle)).text(), "первая версия");
  assert.equal((await copied(forwarded.seq + 1)).forwardAuthor, undefined);
  const legacyPreview = await a.api("forwardPreview", {
    ids: [forwarded.seq + 1],
  });
  assert.equal(legacyPreview.items[0].forwardAuthor, undefined);
  console.log(
    "PASS 1.3 opens forwarded files, current helper suppresses attribution on an edited legacy copy",
  );
  const fromLegacy = await portrait(savedPhoto.avatarVersion);
  assert.equal(fromLegacy.avatar, two);
  assert.notEqual(fromLegacy.avatarVersion, savedPhoto.avatarVersion);
  assert.equal((await portrait(fromLegacy.avatarVersion)).avatar, undefined);
  console.log(
    "PASS old helper reads and replaces photo, upgrade sends exactly the new image",
  );
  assert.equal((await a.sync()).devices[0].alias, alias);
  console.log(
    "PASS personal device alias and session preserved across 1.3 rollback",
  );
  const result = await a.api("cancelUpload", { ticket });
  const afterRollback = (await a.sync()).rooms.find((r) => r.id === "general");
  assert.equal(afterRollback.alerts, "important");
  const returnedKeys = savedRoom(await a.sync()).collectionKeys;
  assert.equal(returnedKeys["Идеи"], firstKeys["Идеи"]);
  assert.notEqual(returnedKeys["Билеты"], firstKeys["Билеты"]);
  console.log(
    "PASS existing collections gain persistent keys, only the one removed and recreated in 1.3 gets a new key",
  );
  const upgradedGroup = await groupFrom(b);
  assert.equal(upgradedGroup.symbol, "🎬");
  assert.equal(upgradedGroup.messagePin, undefined);
  assert.deepEqual(afterRollback.messagePin, baseline.messagePin);
  console.log(
    "PASS existing pins survive upgrade, pins deleted in 1.3 leave no stale summary",
  );
  assert(upgradedGroup.rosterVersion > rosterBefore);
  await a.api(
    "leaveGroup",
    {
      room: group,
      rosterVersion: rosterBefore,
      successor: b.uid,
    },
    409,
  );
  assert.equal((await groupFrom(a)).role, "admin");
  assert.equal((await groupFrom(b)).role, "member");
  console.log(
    "PASS role and membership changes by 1.3 invalidate old exit confirmation",
  );
  assert.equal(upgradedGroup.groupVersion, 1);
  assert.equal(upgradedGroup.about, "Смотрим вместе");
  console.log(
    "PASS group title visible to legacy helper, badge and description intact across rollback",
  );
  assert(afterRollback.pinRank > 0);
  assert.equal(afterRollback.later.seq, seen.seq);
  assert.equal(afterRollback.laterVersion, firstMark.version);
  assert.equal((await groupFrom(b)).laterVersion, undefined);
  assert.equal((await groupFrom(a)).later, undefined);
  assert.notEqual((await groupFrom(a)).laterVersion, oldMark.version);
  console.log(
    "PASS private return point retained through 1.3, cleared on old-server deletion and removal",
  );
  assert.equal(
    (await b.sync()).rooms.find((r) => r.id === "general").pinRank,
    0,
  );
  console.log(
    "PASS personal room pins retained across legacy downgrade without affecting other participants",
  );
  assert.equal(
    (await b.sync()).rooms.find((r) => r.id === "general").alerts,
    "all",
  );
  console.log(
    "PASS 1.3 mute migration, quiet rollback, retained selective mode and legacy unmute",
  );
  assert.equal(afterRollback.discussions[first.seq].first, later.seq);
  assert.equal(afterRollback.discussions[0].seen, seen.seq);
  assert.equal(afterRollback.mentions, 1);
  console.log(
    "PASS 1.3 read floor, newer thread mention preserved across rollback and upgrade",
  );
  assert.equal(
    result.cancelled,
    false,
    "a former release published this file before deleting the message",
  );
  assert(existsSync(dir + "/files/" + file));
  assert((await b.sync()).messages.some((m) => m.text === "До обновления"));
  console.log(
    "PASS rollback and later upgrade protect files published through the previous helper",
  );
  const restored = dir + "/restored";
  assert((await run({ restore: backup, to: restored })).ok);
  await stop();
  await start({ ...cfg, dir: restored, create: false });
  assert.equal(node, original);
  assert.equal((await owner.sync()).uploadAPI, 1);
  assert.equal(await (await owner.file(legacy)).text(), "первая версия");
  await a.api("sync", {}, 401);
  console.log(
    "PASS pre-upgrade backup restored, messages intact and original devices signed out",
  );
} finally {
  await clean();
}
