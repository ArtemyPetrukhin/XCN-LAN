import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { networkInterfaces } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import { Client, clean, ip, owner, start, url } from "./fixture.mjs";

// Optional. Bind the joining browser-equivalent client to another address on
// this same machine. This checks addressing, not the route between two devices.
const localAddress = process.env.XCN_PEER_IP;
function adapter(address) {
  return Object.entries(networkInterfaces()).find(
    ([name, addresses]) =>
      /^en\d+$/.test(name) &&
      addresses.some(
        (a) => !a.internal && a.family === "IPv4" && a.address === address,
      ),
  )?.[0];
}
function endpoints(socket) {
  assert.equal(socket.localAddress, localAddress);
  assert.equal(socket.remoteAddress, ip);
}
class Peer extends Client {
  async api(op, args = {}, status = 200) {
    const req = request(url + "/api/v1", {
      method: "POST",
      localAddress,
      agent: false,
      headers: this.headers,
      signal: AbortSignal.timeout(6000),
    });
    const ready = once(req, "response");
    req.end(JSON.stringify({ op, ...args }));
    const [res] = await ready;
    endpoints(res.socket);
    const chunks = [];
    for await (const data of res) chunks.push(data);
    const body = JSON.parse(Buffer.concat(chunks));
    assert.equal(res.statusCode, status, op + " " + (body.error ?? ""));
    const cookie = res.headers["set-cookie"]?.[0];
    if (cookie) this.headers.Cookie = cookie.split(";")[0];
    return body;
  }
}
function signals(socket) {
  let received = 0;
  socket.on("message", (data) => {
    if (JSON.parse(data).op === "sync") received++;
  });
  return async (operation) => {
    const before = received;
    const result = await operation();
    for (let i = 0; i < 150 && received === before; i++) await wait(20);
    assert(received > before, "No WebSocket update");
    return result;
  };
}
let first, second;
try {
  const listener = adapter(ip),
    peer = adapter(localAddress);
  assert(
    listener && peer && listener !== peer,
    "Set XCN_IP and XCN_PEER_IP to IPv4 addresses on different local en* interfaces",
  );
  await start();
  await owner.sync();
  const guest = await new Peer().join("Рая", "raya");
  const room = (await owner.api("chat", { ids: [guest.uid] })).id;
  first = await owner.connect();
  second = new WebSocket(url.replace(/^http/, "ws") + "/ws", {
    headers: guest.headers,
    localAddress,
    handshakeTimeout: 6000,
  });
  let checked = false;
  second.on("upgrade", (res) => {
    endpoints(res.socket);
    checked = true;
  });
  await once(second, "open");
  assert(checked);
  const toHost = signals(first),
    toGuest = signals(second);
  await wait(150);
  const initial = await guest.sync();
  const { seq } = await toGuest(() => owner.send("Где встречаемся?", room));
  const received = await guest.sync(initial.cursor);
  const question = received.messages.find((m) => m.seq === seq);
  assert.equal(question?.text, "Где встречаемся?");
  const sent = await toHost(() =>
    guest.send("На пристани", room, { reply: seq, quoteText: "Где" }),
  );
  const response = (await owner.sync()).messages.find(
    (m) => m.seq === sent.seq,
  );
  assert.equal(response?.quote, "Где");
  assert.equal(response.text, "На пристани");
  await owner.api("ack", { room, seq: sent.seq, read: true });
  const dialog = (await guest.sync()).rooms.find((r) => r.id === room);
  assert(
    dialog.people.find((person) => person.uid === owner.uid).seen >= sent.seq,
  );
  console.log(
    "PASS separate LAN addresses",
    peer,
    listener,
    "bound HTTP and WebSocket, invitation, direct conversation, quote and receipt",
  );
} finally {
  first?.terminate();
  second?.terminate();
  await clean();
}
