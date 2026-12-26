// A per-run HTTPS host, two browser profiles, no changes to system trust.
import { start, clean, owner, url, node } from "./fixture.mjs";
import { tlsConfig } from "./tls-fixture.mjs";
import { readFileSync } from "node:fs";
import https from "node:https";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

let ca;
function organizer(op, args = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      url + "/api/v1",
      { method: "POST", ca, headers: owner.headers },
      (res) => {
        const data = [];
        res.on("data", (b) => data.push(b));
        res.on("end", () => {
          try {
            assert.equal(res.statusCode, 200);
            resolve(JSON.parse(Buffer.concat(data)));
          } catch (e) {
            reject(e);
          }
        });
        res.on("error", reject);
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify({ op, ...args }));
  });
}
const errors = [];
const browsers = [];
async function signIn(mobile) {
  const browser = mobile
    ? await webkit.launch()
    : await chromium.launch({ channel: "chrome", args: ["--no-proxy-server"] });
  browsers.push(browser);
  // The browser may accept the ephemeral certificate only in this temporary,
  // LAN-only test context. The organizer validates it via the local CA above.
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1220, height: 790 },
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === url) return route.continue();
    errors.push("unexpected external request");
    return route.abort();
  });
  const sockets = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  const label = mobile ? "WebKit" : "Chrome";
  const nick = mobile ? "olya" : "nikita";
  await page.goto(url);
  await page
    .getByPlaceholder("Имя", { exact: true })
    .fill(mobile ? "Оля" : "Никита");
  await page.getByPlaceholder("Ник", { exact: true }).fill(nick);
  await page.getByText("Продолжить", { exact: true }).click();
  await page.locator(".login .code").waitFor();
  const claim = (await organizer("sync")).tickets.find((t) => t.nick === nick);
  assert(claim);
  await organizer("approve", { id: claim.id });
  await page.locator("aside .chat").getByText("Общий", { exact: true }).click();
  await page.locator(".compose textarea").waitFor();
  await page.locator(".connectionBar").waitFor({ state: "detached" });
  const cookie = (await page.context().cookies(url)).find(
    (c) => c.name === "xcn_" + node,
  );
  assert(cookie?.secure && cookie.httpOnly && cookie.sameSite === "Strict");
  assert(
    sockets.some((s) =>
      s.startsWith(url.replace("https://", "wss://") + "/ws?"),
    ),
  );
  const state = await page.evaluate(() => ({
    secure: isSecureContext,
    protocol: performance.getEntriesByType("navigation")[0].nextHopProtocol,
    assets: performance
      .getEntriesByType("resource")
      .filter((r) => r.name.includes("/assets/"))
      .map((r) => [r.nextHopProtocol, r.encodedBodySize]),
  }));
  assert(state.secure);
  assert.equal(state.protocol, "h2");
  assert(
    state.assets.length >= 3 && state.assets.every(([proto]) => proto === "h2"),
  );
  console.log(
    "PASS",
    label,
    "HTTPS/2, WSS, secure session and",
    state.assets.length,
    "local bundles",
  );
  return page;
}
async function relay(from, to, text) {
  await from.locator(".compose textarea").fill(text);
  await from.getByRole("button", { name: "Отправить", exact: true }).click();
  await to.locator("article").getByText(text, { exact: true }).waitFor();
  const data = await organizer("sync");
  assert.equal(data.messages.filter((m) => m.text === text).length, 1);
}
try {
  const cfg = tlsConfig();
  ca = readFileSync(cfg.cert);
  await start(cfg);
  const desktop = await signIn(false);
  const phone = await signIn(true);
  await relay(desktop, phone, "Кто идёт в кино?");
  await relay(phone, desktop, "Я иду!");
  await phone.reload();
  await phone
    .locator("aside .chat")
    .getByText("Общий", { exact: true })
    .click();
  await phone.locator("article").getByText("Я иду!", { exact: true }).waitFor();
  await relay(desktop, phone, "Встречаемся в семь");
  assert.deepEqual(errors, []);
  console.log(
    "PASS HTTPS Chrome → mobile WebKit → Chrome, reload, WSS and single delivery",
  );
} finally {
  await Promise.all(browsers.map((browser) => browser.close()));
  await clean();
}
