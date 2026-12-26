import { start, clean, Client, owner, url } from "./fixture.mjs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
const nonce = () => randomBytes(32).toString("hex");
try {
  await start();
  const a = await new Client().join("Пётр", "petya"),
    b = await new Client().join("Ира", "irina");
  const issue = async (assisted = false) => {
    const dest = assisted ? owner : a;
    const receiver = new Client();
    const { key, code } = await receiver.api("join", {
      nick: "petya",
      link: true,
      assisted,
    });
    const args = { key, attempt: nonce() };
    assert((await receiver.api("claim", args)).waiting);
    const state = await dest.sync();
    await dest.api("approve", { id: state.tickets[0].id, code });
    await receiver.api("claim", args);
    return { receiver, args };
  };
  const { receiver, args } = await issue();
  assert.equal((await a.sync()).devices.length, 2);
  for (const forged of [
    { key: args.key },
    { key: args.key, attempt: nonce() },
    { key: nonce(), attempt: args.attempt },
  ]) {
    await new Client().api("claim", forged, 410);
  }
  const native = new Client();
  delete native.headers.Origin;
  native.headers["X-Client"] = "mac";
  await native.api("claim", args, 410);
  const unrelated = new Client();
  unrelated.headers.Cookie = b.headers.Cookie;
  unrelated.headers["X-XCN-Device"] = "guest";
  await unrelated.api("claim", args, 401);
  delete unrelated.headers["X-XCN-Device"];
  assert.equal((await unrelated.sync()).me, b.uid);
  const replay = new Client();
  assert.equal((await replay.api("cancelJoin", args)).issued, true);
  await replay.api("claim", args);
  await receiver.api("sync", {}, 401);
  const same = await replay.sync();
  assert.equal(same.me, a.uid);
  assert.equal(same.devices.length, 2);
  assert(!JSON.stringify(same).includes(args.attempt));
  await new Client().api("claim", args, 410);
  console.log(
    "PASS same device after lost cookie, wrong attempt, mode, other account, rotated token and first sync close",
  );
  const partial = await issue();
  const cookie = partial.receiver.headers.Cookie;
  partial.receiver.headers["X-XCN-Device"] = "guest";
  await partial.receiver.api("claim", partial.args);
  assert(partial.receiver.headers.Cookie === cookie);
  delete partial.receiver.headers["X-XCN-Device"];
  const socket = await partial.receiver.connect();
  try {
    await new Client().api("claim", partial.args, 410);
  } finally {
    socket.close();
  }
  assert.equal((await partial.receiver.sync()).devices.length, 3);
  console.log(
    "PASS delivered cookie, lost body, socket confirmation prevents reuse",
  );
  const oldIDs = (await a.sync()).devices.map((d) => d.id);
  const dropped = await issue();
  const addition = (await a.sync()).devices.find((d) => !oldIDs.includes(d.id));
  assert(addition);
  await a.api("revoke", { id: addition.id });
  await new Client().api("claim", dropped.args, 410);
  assert.equal((await a.sync()).devices.length, 3);
  const moved = await issue(true);
  await a.api("sync", {}, 401);
  const restored = new Client();
  await restored.api("claim", moved.args);
  const recovered = await restored.sync();
  assert.equal(recovered.me, a.uid);
  assert.equal(recovered.devices.length, 1);
  await new Client().api("claim", moved.args, 410);
  assert.equal((await b.sync()).me, b.uid);
  console.log(
    "PASS revoked device stays revoked and assisted recovery executes once",
  );
} finally {
  await clean();
}
