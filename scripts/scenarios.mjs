import {
  start,
  stop,
  clean,
  owner,
  cfg,
  dir,
  Client,
  url,
  ip,
  node,
  run,
  host,
} from "./fixture.mjs";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import https from "node:https";
import WebSocket from "ws";
import assert from "node:assert/strict";
function event(ws, op) {
  return new Promise((resolve, reject) => {
    let t = setTimeout(() => reject(Error("no event " + op)), 3000);
    function check(msg) {
      let e = JSON.parse(msg);
      if (e.op === op) {
        clearTimeout(t);
        ws.off("message", check);
        resolve(e);
      }
    }
    ws.on("message", check);
  });
}
try {
  let local =
    execFileSync("scutil", ["--get", "LocalHostName"], {
      encoding: "utf8",
    }).trim() + ".local";
  assert((await run({ ...cfg, nick: "" })).error);
  assert(!existsSync(dir + "/space.db"));
  await start({ ...cfg, local });
  console.log("PASS invalid profile retry");
  const fromLocal = await fetch(
    "http://" + local + ":" + cfg.port + "/health",
    { signal: AbortSignal.timeout(4000) },
  )
    .then((r) => r.json())
    .catch(() => null);
  console.log(
    fromLocal?.node === node
      ? "PASS .local resolved"
      : "SKIP .local resolution unavailable on selected adapter",
  );
  assert.equal(
    (
      await fetch(url + "/health", {
        headers: { Origin: "http://other.invalid" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await fetch(url + "/api/v1", { method: "POST", body: "{}" })).status,
    403,
  );
  const denied = new Client(),
    claim = await denied.api("join", { name: "Тест", nick: "test" });
  const id = (await owner.sync()).tickets[0].id;
  await owner.api("deny", { id });
  await denied.api("claim", { key: claim.key }, 403);
  await owner.api("approve", { id }, 410);
  const a = await new Client().join("Юля", "yulia"),
    b = await new Client().join("Павел", "pavel");
  const room = (await a.api("chat", { ids: [b.uid] })).id;
  const ao = await a.connect(),
    bo = await b.connect();
  const open = (ws) => ws.send(JSON.stringify({ op: "open", room }));
  open(ao);
  await pause(120);
  const off = event(ao, "together");
  open(bo);
  assert.equal((await off).value, false);
  await a.api("prefs", { key: "together", value: true });
  await b.api("prefs", { key: "together", value: true });
  const on = event(bo, "together");
  open(ao);
  assert.equal((await on).value, true);
  await pause(70);
  const wave = event(bo, "wave");
  ao.send(JSON.stringify({ op: "wave", x: 0.42, room }));
  assert.equal((await wave).x, 0.42);
  assert.equal((await a.sync()).messages.length, 0);
  const { seq } = await a.send("Дождь", room, { silent: true, rain: true });
  await b.api("react", { room, seq, emoji: "👍" });
  const poll = await b.send("Завтра?", room, {
    options: ["Да", "Нет"],
    reply: seq,
  });
  await a.api("vote", { room, seq: poll.seq, index: 1 });
  let snap = await a.sync();
  assert(snap.messages.find((x) => x.seq === seq).silent);
  assert(snap.messages.find((x) => x.seq === seq).rain);
  assert.deepEqual(snap.messages.find((x) => x.seq === poll.seq).myVotes, [1]);
  assert.equal(snap.messages.find((x) => x.seq === poll.seq).quote, "Дождь");
  await a.api("edit", { seq, room, text: "Капли дождя" });
  assert.equal(
    (await b.api("search", { room, query: "КАПЛИ" })).messages.length,
    1,
  );
  await b.api("ack", { room, seq: poll.seq, read: true });
  await a.api("delete", { room, seq });
  const changes = await b.sync(snap.cursor);
  assert(changes.messages[0].deleted);
  assert.equal(changes.rooms.find((r) => r.id === room).seen, poll.seq);
  console.log(
    "PASS denial, origin, CSRF, opt-in waves, silence, rain, polls, reply, reaction, search, edit, delete, cursor, read",
  );
  const group = (await a.api("chat", { title: "Отдел", ids: [b.uid] })).id;
  await b.api("member", { room: group, id: owner.uid, role: "admin" }, 403);
  await a.api("member", { room: group, id: b.uid, role: "admin" });
  await b.api("member", { room: group, id: owner.uid, role: "member" });
  let doc = await a.upload(group, "памятка.txt", "local");
  await a.send("файл", group, { file: doc });
  assert.equal((await owner.file(doc)).status, 200);
  await a.api("member", { room: group, id: owner.uid, role: "remove" });
  assert.equal((await owner.file(doc)).status, 403);
  await a.api("mute", { room: group, value: true });
  await a.api("archive", { room: group, value: true });
  let g = (await a.sync()).rooms.find((r) => r.id === group);
  assert(g.mute && g.archive);
  for (const ext of ["jpeg", "heic"]) {
    const path = dir + "/photo." + ext;
    execFileSync("sips", [
      "-s",
      "format",
      ext,
      process.env.SAMPLE,
      "--out",
      path,
    ]);
    const data = readFileSync(path),
      id = await a.upload(room, "проба." + ext, data);
    await a.send("Снимок", room, { file: id });
    let orig = await b.file(id);
    assert(data.equals(Buffer.from(await orig.arrayBuffer())));
    let preview = await fetch(url + "/api/v1/file/" + id + "?preview", {
      headers: b.headers,
    });
    assert.equal(preview.headers.get("content-type"), "image/jpeg");
    assert((await preview.arrayBuffer()).byteLength > 0);
  }
  console.log(
    "PASS group roles, revoke membership, mute, archive, HEIC/JPEG originals and previews",
  );
  const cid = crypto.randomUUID();
  const body = JSON.stringify({
    op: "send",
    text: "Повтор после обрыва",
    cid,
    room,
  });
  const sock = connect(cfg.port, ip);
  await once(sock, "connect");
  sock.pause();
  sock.write(
    [
      "POST /api/v1 HTTP/1.1",
      "Host: " + ip + ":" + cfg.port,
      "X-XCN: " + node,
      "Cookie: " + a.headers.Cookie,
      "Content-Type: application/json",
      "Content-Length: " + Buffer.byteLength(body),
      "",
      "",
    ].join("\r\n") + body,
  );
  let ok = false;
  for (let i = 0; i < 40; i++) {
    if ((await b.sync()).messages.some((x) => x.cid === cid)) {
      ok = true;
      break;
    }
    await pause(50);
  }
  assert(ok);
  sock.destroy();
  ao.terminate();
  await a.send("Повтор после обрыва", room, { cid });
  assert.equal(
    (await b.sync()).messages.filter((x) => x.cid === cid).length,
    1,
  );
  bo.close();
  console.log(
    "PASS dropped HTTP response and WebSocket after commit, retry exactly once",
  );
  await stop();
  const key = dir + "/test.key",
    cert = dir + "/test.crt",
    conf = dir + "/tls.conf";
  writeFileSync(
    conf,
    "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=v3\n[dn]\nCN=" +
      ip +
      "\n[v3]\nsubjectAltName=IP:" +
      ip +
      "\nbasicConstraints=critical,CA:true\n",
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-days",
      "1",
      "-keyout",
      key,
      "-out",
      cert,
      "-config",
      conf,
    ],
    { stdio: "ignore" },
  );
  await start({ ...cfg, create: false, pilot: false, domain: ip, key, cert });
  let ca = readFileSync(cert);
  const health = await new Promise((resolve, reject) =>
    https
      .get(url + "/health", { ca }, (r) => {
        let s = "";
        r.on("data", (d) => (s += d));
        r.on("end", () => resolve(JSON.parse(s)));
      })
      .on("error", reject),
  );
  assert.equal(health.pilot, false);
  const wss = new WebSocket(url.replace("https", "wss") + "/ws", {
    ca,
    headers: owner.headers,
  });
  await once(wss, "open");
  let pong = event(wss, "pong");
  wss.send('{"op":"ping"}');
  await pong;
  wss.close();
  console.log(
    "PASS HTTPS & WSS, ephemeral certificate trusted only by test process",
  );
} finally {
  await clean();
}
