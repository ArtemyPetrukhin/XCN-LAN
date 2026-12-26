import {
  start,
  stop,
  cfg,
  dir,
  owner,
  run,
  clean,
  Client,
} from "./fixture.mjs";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const phone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";
const pc =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36";
function clientWith(agent) {
  const c = new Client();
  c.headers["User-Agent"] = agent + " TestTail/NEVER_STORE_THIS";
  return c;
}
const sockets = [];
const connect = async (c) => {
  const ws = await c.connect();
  const closed = once(ws, "close");
  sockets.push(ws);
  return { ws, closed };
};
const devices = async (c) => (await c.sync()).devices;
const someDevice = async (c, id) => (await devices(c)).find((d) => d.id === id);
const online = async (c, id, expected) => {
  for (let i = 0; i < 80; i++) {
    if ((await someDevice(c, id))?.online === expected) return;
    await delay(25);
  }
  assert.fail("stale device presence");
};
try {
  await start();
  const initial = await owner.sync();
  assert.equal(initial.deviceAPI, 1);
  const member = await clientWith(pc).join("Мария", "maria");
  const a = await clientWith(phone).join("", "maria", true, member);
  const b = await clientWith(pc).join("", "maria", true, member);
  const other = await new Client().join("Влад", "vlad");
  const ownerBrowser = await clientWith(phone).join("", "vera", true, owner);
  const mine = await devices(member);
  assert.equal(mine.length, 3);
  assert.equal(mine[0].id, member.device);
  assert(
    mine.every(
      (d) => d.uid === member.uid && !("secret" in d) && d.online === false,
    ),
  );
  assert.equal(mine[0].label, "Chrome · Windows");
  assert.equal(
    (await someDevice(member, a.device)).label,
    "Привязка · Safari · iPhone",
  );
  assert.equal((await devices(other)).length, 1);
  const view = await connect(member);
  const tab = await connect(a);
  const duplicate = await connect(a);
  await online(member, a.device, true);
  await online(member, b.device, false);
  duplicate.ws.close();
  await duplicate.closed;
  await online(member, a.device, true);
  tab.ws.close();
  await tab.closed;
  await online(member, a.device, false);
  const alias = "Личный телефон";
  await member.api("deviceName", { id: a.device, name: " " + alias + " " });
  await a.api(
    "deviceName",
    { id: a.device, name: "Перезапись", previous: "" },
    409,
  );
  assert.equal((await someDevice(a, a.device)).alias, alias);
  await a.api("deviceName", { id: a.device, name: alias, previous: alias });
  const dump = execFileSync(
    "sqlite3",
    [dir + "/space.db", ".timeout 5000", ".dump"],
    { encoding: "utf8" },
  );
  assert(!dump.includes("NEVER_STORE_THIS"));
  assert(dump.includes(alias));
  assert.equal((await someDevice(a, member.device)).alias || "", "");
  assert(!JSON.stringify(await owner.sync()).includes(alias));
  const visible = await someDevice(owner, a.device);
  assert(!("alias" in visible) && !("online" in visible));
  for (const name of [
    null,
    true,
    [],
    {},
    42,
    "a".repeat(41),
    "Стол\nКухня",
    "Иван\u202eMac",
  ]) {
    await member.api("deviceName", { id: a.device, name }, 400);
  }
  for (const c of [owner, other, ownerBrowser]) {
    await c.api("deviceName", { id: a.device, name: "Другое имя" }, 403);
  }
  await owner.api("deviceName", { id: owner.device, name: "Замена" }, 403);
  await a.api("deviceName", { id: b.device, name: "Для теста" });
  await b.api("deviceName", { id: b.device, name: "" });
  assert.equal((await someDevice(a, b.device)).alias || "", "");
  assert(
    !JSON.stringify((await owner.sync()).devices).includes("NEVER_STORE_THIS"),
  );
  console.log(
    "PASS coarse device types, same-device tabs, private aliases, validation and host boundary",
  );
  view.ws.close();
  await view.closed;
  await stop();
  await start({ ...cfg, create: false });
  await owner.sync();
  assert.equal((await someDevice(member, a.device)).alias, alias);
  await online(member, a.device, false);
  const active = await connect(member);
  const second = await connect(a);
  const third = await connect(b);
  const thirdTab = await connect(b);
  const pending = new Client();
  const ticket = await pending.api("join", { nick: "maria", link: true });
  const request = (await a.sync()).tickets.find((t) => t.code === ticket.code);
  await a.api("approve", { id: request.id });
  for (const ids of [null, "bad", [], [0], [""], [a.device, a.device]]) {
    await member.api("revokeOthers", { ids }, 400);
  }
  for (const replacement of [
    member.device,
    other.device,
    owner.device,
    "stale",
  ]) {
    await member.api("revokeOthers", { ids: [a.device, replacement] }, 409);
  }
  await member.api("revokeOthers", { ids: [a.device] }, 409);
  assert((await someDevice(a, a.device)).online);
  assert.equal((await devices(member)).length, 3);
  assert.equal(
    (await member.api("revokeOthers", { ids: [b.device, a.device] })).count,
    2,
  );
  await member.api("revokeOthers", { ids: [a.device, b.device] }, 409);
  await Promise.race([
    Promise.all([second.closed, third.closed, thirdTab.closed]),
    delay(2000, undefined, { ref: false }).then(() =>
      assert.fail("socket remained open"),
    ),
  ]);
  assert.equal(active.ws.readyState, 1);
  await pending.api("claim", { key: ticket.key }, 410);
  await a.api("sync", {}, 401);
  await b.api("sync", {}, 401);
  assert.equal((await devices(member)).length, 1);
  assert.equal(
    execFileSync(
      "sqlite3",
      [
        dir + "/space.db",
        ".timeout 5000",
        "SELECT count(*) FROM device_names;",
      ],
      { encoding: "utf8" },
    ).trim(),
    "0",
  );
  await member.api("deviceName", { id: b.device, name: "Поздно" }, 403);
  assert.equal((await devices(other)).length, 1);
  await owner.api("revokeOthers", { ids: [ownerBrowser.device] });
  await ownerBrowser.api("sync", {}, 401);
  assert((await devices(owner)).some((d) => d.host));
  await owner.api("revoke", { id: owner.device }, 403);
  await other.sync();
  await member.sync();
  console.log(
    "PASS restart retains names, stale list cannot revoke, all selected sockets close, current and other accounts retained",
  );
  active.ws.close();
  await active.closed;
  await member.api("deviceName", { id: member.device, name: alias });
  const backup = dir + "/session-backup";
  assert((await run({ dir, to: backup })).ok);
  const backupDB = backup + "/space.db";
  assert(!readFileSync(backupDB).includes(Buffer.from(alias)));
  assert.equal(
    execFileSync(
      "sqlite3",
      [
        backupDB,
        "SELECT count(*) FROM sqlite_master WHERE name='device_names';",
      ],
      { encoding: "utf8" },
    ).trim(),
    "0",
  );
  await stop();
  await start({ ...cfg, dir: backup, create: false });
  const restored = await owner.sync();
  assert.equal(restored.devices.length, 1);
  assert(!JSON.stringify(restored).includes(alias));
  await member.api("sync", {}, 401);
  console.log(
    "PASS clean backup has only new host, no previous sessions or personal device names",
  );
} finally {
  for (const ws of sockets) ws.close();
  await clean();
}
