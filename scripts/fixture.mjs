import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import assert from "node:assert/strict";
import WebSocket from "ws";
export const ip =
  process.env.XCN_IP ||
  Object.entries(networkInterfaces())
    .filter(([k]) => /^en\d+$/.test(k))
    .flatMap(([, v]) => v)
    .find(
      (x) =>
        x.family === "IPv4" &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address),
    )?.address;
export const dir = mkdtempSync(tmpdir() + "/xcn-check-"),
  cfg = {
    dir,
    ip,
    port: +process.env.XCN_PORT || 18877,
    pilot: true,
    name: "Вера",
    nick: "vera",
    space: "Маяк",
    create: true,
  };
let children = new Set();
export async function run(c) {
  const child = spawn(process.env.XCN_SERVER, {
    stdio: ["pipe", "pipe", "inherit"],
  });
  children.add(child);
  child.on("exit", (code) => {
    children.delete(child);
    // A race on shutdown may occur after the last HTTP assertion.
    if (process.env.XCN_RACE === "1" && code === 66) {
      console.error("FAIL Go race detector");
      process.exitCode = 1;
    }
  });
  child.stdin.write(JSON.stringify(c) + "\n");
  const [d] = await once(child.stdout, "data");
  return { child, ...JSON.parse(d.toString()) };
}
export let host, url, node, owner;
export async function start(c = cfg) {
  host = await run(c);
  assert(!host.error, host.error);
  url = host.url;
  node = host.node;
  owner = new Client(host.token);
  return owner;
}
export async function stop() {
  let ch = host.child;
  ch.stdin.end();
  await once(ch, "exit");
}
export async function clean() {
  for (const c of children) c.stdin.end();
  await Promise.all([...children].map((c) => once(c, "exit")));
  rmSync(dir, { recursive: true, force: true });
}
export class Client {
  constructor(token) {
    this.headers = {
      "X-XCN": node,
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : { Origin: url }),
    };
  }
  async api(op, args = {}, status = 200) {
    let res = await fetch(url + "/api/v1", {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({ op, ...args }),
    });
    let result = await res.json();
    assert.equal(res.status, status, op + " " + (result.error || ""));
    if (res.headers.has("set-cookie"))
      this.headers.Cookie = res.headers.get("set-cookie").split(";")[0];
    return result;
  }
  async sync(cursor = 0) {
    let r = await this.api("sync", { cursor });
    this.uid = r.me;
    this.device = r.device;
    return r;
  }
  async connect() {
    let ws = (this.ws = new WebSocket(url.replace("http", "ws") + "/ws", {
      headers: this.headers,
    }));
    await once(ws, "open");
    return ws;
  }
  send(text, room = "general", extra = {}) {
    return this.api("send", { cid: crypto.randomUUID(), text, room, ...extra });
  }
  async join(name, nick, link = false, auth = owner) {
    let claim = await this.api("join", { name, nick, link });
    await this.api("sync", {}, 401);
    let q = (await auth.sync()).tickets.find((t) => t.code === claim.code);
    assert(q);
    await auth.api("approve", { id: q.id });
    await this.api("claim", { key: claim.key });
    await this.api("claim", { key: claim.key }, 410);
    await this.sync();
    return this;
  }
  async upload(room, name, body) {
    let r = await fetch(
      url + "/api/v1/upload?room=" + room + "&name=" + encodeURIComponent(name),
      { method: "POST", headers: this.headers, body },
    );
    assert.equal(r.status, 200);
    return (await r.json()).file;
  }
  file(id) {
    return fetch(url + "/api/v1/file/" + id, { headers: this.headers });
  }
}
