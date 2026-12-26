import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { start, clean, Client, owner } from "./fixture.mjs";

const channels = [];
async function monitor(client) {
  const socket = await client.connect();
  channels.push(socket);
  const log = [];
  socket.on("message", (data) => {
    if (JSON.parse(data).op === "sync") log.push(true);
  });
  return log;
}
try {
  await start();
  const existing = await new Client().join("Люба", "luba");
  const guest = new Client();
  const hostSignals = await monitor(owner),
    friendSignals = await monitor(existing);
  const userCount = (await owner.sync()).users.length;
  const body = { name: "Коля", nick: "kolya" };
  const ticket = await guest.api("join", body);
  assert.equal(ticket.canCancel, true);
  assert.equal(ticket.expiresIn, 180);
  const state = await guest.api("claim", { key: ticket.key });
  assert(state.waiting && state.expiresIn > 175 && state.expiresIn <= 180);
  const visible = (await owner.sync()).tickets[0];
  assert.equal(visible.code, ticket.code);
  assert(!("key" in visible));
  for (const key of [visible.code, visible.id, "", ticket.key.slice(0, -1)]) {
    assert.deepEqual(await guest.api("cancelJoin", { key }), { ok: true });
    assert.equal((await owner.sync()).tickets.length, 1);
  }
  await wait(160);
  hostSignals.length = friendSignals.length = 0;
  assert.deepEqual(await guest.api("cancelJoin", { key: ticket.key }), {
    ok: true,
  });
  for (let i = 0; i < 80 && !hostSignals.length; i++) await wait(25);
  assert(hostSignals.length);
  assert.equal(friendSignals.length, 0);
  const withdraw = async (q) => {
    assert.deepEqual(await guest.api("cancelJoin", { key: q.key }), {
      ok: true,
    });
    await guest.api("claim", { key: q.key }, 410);
  };
  await withdraw(ticket);
  await owner.api("approve", { id: visible.id }, 410);
  assert.equal((await owner.sync()).tickets.length, 0);
  console.log(
    "PASS 3 minute expiry, scoped cancellation, identifier and code not valid for withdrawal, duplicate receipt",
  );

  const before = await existing.sync();
  for (const assisted of [false, true]) {
    const q = await guest.api("join", { nick: "luba", link: true, assisted });
    const recipient = assisted ? owner : existing;
    const [req] = (await recipient.sync()).tickets;
    assert(req && req.nick === "luba");
    await recipient.api("approve", { id: req.id, code: q.code });
    await withdraw(q);
    const after = await existing.sync();
    assert.equal(after.device, before.device);
    assert.equal(after.devices.length, before.devices.length);
  }
  const approved = await guest.api("join", body);
  await owner.api("approve", { id: (await owner.sync()).tickets[0].id });
  await withdraw(approved);
  assert.equal((await owner.sync()).users.length, userCount);
  console.log(
    "PASS approved yet unclaimed link, assisted transfer and registration leave all profiles and sessions intact",
  );

  const active = await guest.api("join", body);
  await owner.api("approve", { id: (await owner.sync()).tickets[0].id });
  await guest.api("claim", { key: active.key });
  const signed = await guest.sync();
  await withdraw(active);
  assert.equal((await guest.sync()).device, signed.device);
  const next = new Client();
  const link = await next.api("join", { nick: "kolya", link: true });
  next.headers.Cookie = guest.headers.Cookie;
  next.headers["X-XCN-Device"] = "guest";
  await next.api("claim", { key: link.key }, 401);
  await next.api("cancelJoin", { key: link.key });
  assert.equal((await guest.sync()).tickets.length, 0);
  assert.equal((await guest.sync()).device, signed.device);
  console.log(
    "PASS a completed session survives cancellation, another tab cannot swap it and can still withdraw its own request",
  );
} finally {
  for (const socket of channels) socket.close();
  await clean();
}
