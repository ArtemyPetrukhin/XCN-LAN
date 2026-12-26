// Run with scripts/hosted-test.sh. All devices, keys and uploads are disposable.
// No calls to Railway, changes to system trust, or real authenticator required.
import { chromium, webkit } from "playwright";
import { randomBytes, createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "xcn-https-"));
const secret = randomBytes(32).toString("hex");
const errors = [];
let chat, tls, desktop, mobile, origin, apiPort;
const shots = process.env.XCN_TEST_SHOTS;
const screenshot = async (page, name) => {
  if (shots) await page.screenshot({ path: join(shots, name + ".png") });
};
const stop = async () => {
  if (chat && chat.exitCode === null) {
    chat.kill("SIGTERM");
    await once(chat, "exit");
  }
};
async function backend() {
  chat = spawn(process.env.XCN_SERVER, ["serve"], {
    env: {
      PATH: process.env.PATH,
      PORT: String(apiPort),
      XCN_DATA: join(dir, "store"),
      XCN_HOST: new URL(origin).host,
      XCN_OWNER_SHA256: createHash("sha256").update(secret).digest("hex"),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const ready = await Promise.race([
    once(chat.stdout, "data").then(([x]) => x.toString()),
    once(chat, "exit").then(() => ""),
  ]);
  assert.match(ready, /ready/);
}
async function serve() {
  const key = join(dir, "key.pem"),
    cert = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-x509",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  apiPort = probe.address().port;
  probe.close();
  await once(probe, "close");
  function params(req) {
    return {
      host: "127.0.0.1",
      port: apiPort,
      method: req.method,
      path: req.url,
      headers: {
        ...req.headers,
        "x-real-ip": "127.0.0.1",
        "x-forwarded-proto": "https",
      },
    };
  }
  tls = https.createServer(
    { cert: readFileSync(cert), key: readFileSync(key) },
    (req, res) => {
      const upstream = http.request(params(req), (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      upstream.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    },
  );
  tls.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    const upstream = http.request(params(req));
    upstream.on("upgrade", (res, ws, buffer) => {
      ws.on("error", () => socket.destroy());
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          Object.entries(res.headers)
            .map(([k, v]) => k + ": " + v)
            .join("\r\n") +
          "\r\n\r\n",
      );
      if (head.length) ws.write(head);
      if (buffer.length) socket.write(buffer);
      ws.pipe(socket);
      socket.pipe(ws);
      socket.on("close", () => ws.destroy());
      ws.on("close", () => socket.destroy());
    });
    upstream.on("error", () => socket.destroy());
    upstream.on("response", () => socket.destroy());
    upstream.end();
  });
  tls.listen(0, "127.0.0.1");
  await once(tls, "listening");
  origin = "https://localhost:" + tls.address().port;
  await backend();
}
async function newPage(phone = false) {
  const browser = phone ? mobile : desktop;
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1360, height: 890 },
    isMobile: phone,
    hasTouch: phone,
    locale: "ru-RU",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().startsWith("http") && !r.url().startsWith(origin + "/"))
      errors.push("external request");
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.copied = value;
        },
      },
    });
  });
  return page;
}
const btn = (p, name) => p.getByRole("button", { name, exact: true });
async function joinChat(page, url, name, nick, submit) {
  await page.goto(url);
  await page.getByPlaceholder("Имя", { exact: true }).fill(name);
  await page.getByPlaceholder("Ник", { exact: true }).fill(nick);
  assert.equal(new URL(page.url()).hash, "");
  await btn(page, submit).click();
}
async function inside(p) {
  await p.locator("aside .chat").getByText("Общий", { exact: true }).waitFor();
  await p.locator(".connectionBar").waitFor({ state: "detached" });
  const ck = (await p.context().cookies()).find((k) =>
    k.name.startsWith("__Host-xcn_"),
  );
  assert(ck?.httpOnly && ck.secure && ck.sameSite === "Strict");
}
const openGeneral = async (p) => {
  await p.locator("aside .chat").getByText("Общий", { exact: true }).click();
  await p.locator(".compose textarea").waitFor();
};
const send = async (a, b, text) => {
  await a.locator(".compose textarea").fill(text);
  await btn(a, "Отправить").click();
  await b.locator("article").getByText(text, { exact: true }).waitFor();
};
const auth = async (page, op, data = {}) =>
  page.evaluate(
    async ({ op, data }) => {
      const h = await (await fetch("/health")).json();
      const resp = await fetch("/api/v1", {
        method: "POST",
        headers: { "X-XCN": h.node, "Content-Type": "application/json" },
        body: JSON.stringify({ op, ...data }),
      });
      const payload = await resp.json();
      return { status: resp.status, payload };
    },
    { op, data },
  );

let owner, friend, applicant;
try {
  await serve();
  desktop = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  mobile = await webkit.launch();
  owner = await newPage();
  const cdp = await owner.context().newCDPSession(owner);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  await joinChat(
    owner,
    origin + "/#owner/" + secret,
    "Владелец",
    "owner",
    "Создать профиль владельца",
  );
  await inside(owner);
  console.log("PASS owner activation and strict cookie");
  await owner.locator(".offerKey").click();
  await owner.locator(".offerKey").waitFor({ state: "detached" });
  assert.equal(
    (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials
      .length,
    1,
  );
  assert.equal((await auth(owner, "logout")).status, 200);
  await owner.reload();
  await btn(owner, "У меня есть профиль").click();
  await btn(owner, "Войти с ключом").click();
  await inside(owner);
  console.log("PASS passkey creation and return on clean session");
  await btn(owner, "Пригласить друга").click();
  await owner.getByPlaceholder("Для кого (необязательно)").fill("Для Алисы");
  await btn(owner, "Создать разовую ссылку").click();
  await btn(owner, "Копировать ссылку").click();
  const invitation = await owner.evaluate(() => window.copied);
  assert.match(invitation, /#invite\/[a-f0-9]{64}$/);
  await screenshot(owner, "invite");
  await owner.keyboard.press("Escape");
  await openGeneral(owner);
  friend = await newPage(true);
  await friend.goto(invitation);
  await btn(friend, "Войти по приглашению").waitFor();
  await screenshot(friend, "mobile");
  // The first view must not spend the invitation, even when a link preview loads.
  await joinChat(friend, invitation, "Алиса", "alisa", "Войти по приглашению");
  await inside(friend);
  await openGeneral(friend);
  await send(friend, owner, "ХСН на связи");
  await send(owner, friend, "Отлично, вижу!");
  await screenshot(friend, "chat");
  console.log("PASS one-click invitation, mobile WebKit ↔ Chrome via WSS");
  applicant = await newPage();
  await joinChat(
    applicant,
    invitation,
    "Тест",
    "other",
    "Войти по приглашению",
  );
  await applicant
    .getByRole("alert")
    .filter({ hasText: "Ссылка уже использована" })
    .waitFor();
  await btn(applicant, "Отправить заявку").click();
  const code = await applicant.locator(".login .code").innerText();
  await applicant.close();
  await stop();
  await backend();
  await owner.reload();
  await inside(owner);
  await owner.locator(".accessNotice button").click();
  await owner.getByText(code, { exact: true }).waitFor();
  await screenshot(owner, "requests");
  await btn(owner, "Принять").click();
  await btn(owner, "Готово").click();
  applicant = await applicant.context().newPage();
  applicant.setDefaultTimeout(9000);
  await applicant.goto(origin);
  await inside(applicant);
  assert.equal((await auth(applicant, "sync")).payload.users.length, 3);
  assert.equal((await auth(applicant, "createInvite")).status, 403);
  console.log(
    "PASS request resumed after closed tab + server restart, member cannot mint links",
  );
  await friend.reload();
  await inside(friend);
  const data = (await auth(friend, "sync")).payload;
  assert(data.messages.some((m) => m.text === "Отлично, вижу!"));
  assert.equal(data.users.length, 3);
  assert.deepEqual(errors, []);
  console.log("PASS session and history across restart, no script errors");
} catch (e) {
  for (const [i, p] of [owner, friend, applicant].entries()) {
    if (!p || p.isClosed()) continue;
    await screenshot(p, "failed" + i);
    console.error(
      (await p.locator("body").innerText())
        .slice(-370)
        .replace(/[0-9a-f]{60,}/g, "[redacted]"),
    );
  }
  console.error(errors);
  throw e;
} finally {
  await desktop?.close();
  await mobile?.close();
  tls?.close();
  tls?.closeAllConnections();
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
