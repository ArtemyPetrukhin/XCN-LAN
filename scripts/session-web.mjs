// All identities here are synthetic. A second tab can replace the shared
// cookie while the first tab is asleep with a draft or pending message.
import assert from "node:assert/strict";
import { webkit, chromium } from "playwright";
import WebSocket from "ws";
import {
  Client,
  cfg,
  start,
  stop,
  clean,
  owner,
  url,
  node,
} from "./fixture.mjs";

const input = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const openRoom = async (p) => {
  await p.getByText("Общий", { exact: true }).click();
  await input(p).waitFor();
  await p.locator("main > .notice").waitFor({ state: "hidden" });
};
const useAccount = (ctx, user) =>
  ctx.addCookies([
    {
      name: "xcn_" + node,
      value: user.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
      url,
    },
  ]);

async function test(browser, platform) {
  const errors = [];
  const a = await new Client().join("Саша", "sasha" + platform);
  const b = await new Client().join("Нина", "nina" + platform);
  const ctx = await browser.newContext({
    isMobile: platform === "ios",
    hasTouch: platform === "ios",
    viewport:
      platform === "ios"
        ? { width: 390, height: 844 }
        : { width: 1100, height: 800 },
  });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
    await useAccount(ctx, a);
    await p.goto(url);
    await openRoom(p);
    const draft = "Пишу из старой вкладки " + platform;
    await input(p).fill(draft);
    const message = p.locator("article .body").getByText(draft);
    const switchNotice = p.getByText("В другой вкладке сменился профиль");
    // Make send the first request to see the new cookie. Otherwise a
    // background sync can correctly close the old UI before we click,
    // leaving the stale-send path untested.
    let resume;
    const barrier = new Promise((resolve) => {
      resume = resolve;
    });
    let attempts = 0;
    const block = async (route) => {
      if (route.request().postDataJSON().op === "send") {
        attempts++;
        // A revoked login must still close if the HTTP 401 body was cut off.
        if (platform === "ios") {
          const response = await route.fetch();
          assert.equal(response.status(), 401);
          return route.fulfill({ response, body: "{" });
        }
        return route.continue();
      }
      await barrier;
      try {
        await route.continue();
      } catch (e) {
        // The old page aborts its pending sync/ack on session change.
        // WebKit can mark these routes handled before the barrier opens.
        if (!/Route is already handled/.test(e.message)) throw e;
      }
    };
    await p.route("**/api/v1", block);
    try {
      await useAccount(ctx, b);
      await p.getByRole("button", { name: "Отправить", exact: true }).click();
      await message.or(switchNotice).first().waitFor();
      assert.equal(attempts, 1);
    } finally {
      resume();
      await p.unroute("**/api/v1", block);
    }
    assert(
      !(await owner.sync()).messages.some((m) => m.text === draft),
      "A message was sent under a different session",
    );
    await switchNotice.waitFor();
    await p.getByRole("button", { name: "Открыть текущий профиль" }).click();
    await openRoom(p);
    assert.equal(await input(p).inputValue(), "");
    const normal = "Из новой вкладки " + platform;
    await input(p).fill(normal);
    await p.getByRole("button", { name: "Отправить", exact: true }).click();
    await p.locator("article .body").getByText(normal).waitFor();
    assert.equal(
      (await owner.sync()).messages.find((m) => m.text === normal).uid,
      b.uid,
    );
    // Simulate the same transition after the old client has queued text
    // offline. Its cursor and cached outbox may never be used for a new login.
    await stop();
    await p
      .getByText(/Нет связи/)
      .first()
      .waitFor();
    const pending = "Очередь Нины " + platform;
    await input(p).fill(pending);
    await p.getByRole("button", { name: "Отправить", exact: true }).click();
    await p
      .getByText(/В очереди/)
      .first()
      .waitFor();
    await useAccount(ctx, a);
    await start({ ...cfg, create: false });
    // Wait for the actual reconnect. A manual click can race the automatic
    // attempt and target an already dismissed banner. The manual path is
    // tested separately with a controlled offline state in reconnect-web.
    await switchNotice.waitFor();
    await p.getByRole("button", { name: "Открыть текущий профиль" }).click();
    await openRoom(p);
    assert.equal(await input(p).inputValue(), "");
    const waiting = p.locator(".pending").filter({ hasText: draft });
    await waiting.filter({ hasText: /подтвердите отправку/ }).waitFor();
    assert(
      !(await owner.sync()).messages.some(
        (m) => m.text === pending || m.text === draft,
      ),
    );
    await waiting.click();
    await p.getByText("Повторить отправку", { exact: true }).click();
    await p.locator("article .body").getByText(draft).waitFor();
    const sent = (await owner.sync()).messages.filter((m) => m.text === draft);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].uid, a.uid);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      platform,
      "tab transition, disjoint drafts and offline sends, explicit resume",
    );
  } finally {
    await ctx.close();
  }
}
async function twoTabs(browser) {
  const ctx = await browser.newContext();
  try {
    const p = await ctx.newPage(),
      q = await ctx.newPage();
    ctx.setDefaultTimeout(12000);
    await Promise.all([p.goto(url), q.goto(url)]);
    for (const [page, nick] of [
      [p, "sima"],
      [q, "rita"],
    ]) {
      await page.getByPlaceholder("Имя").fill(nick);
      await page.getByPlaceholder("Ник").fill(nick);
    }
    // Slow the response longer than the polling interval. A second claim
    // would consume a spent ticket and could displace the first response.
    let claims = 0;
    await p.route("**/api/v1", async (route) => {
      if (route.request().postDataJSON()?.op !== "claim")
        return route.continue();
      claims++;
      const response = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 1600));
      await route.fulfill({ response });
    });
    await p.getByText("Продолжить", { exact: true }).click();
    await p.locator(".login .code").waitFor();
    const ticket = (await owner.sync()).tickets.find((t) => t.nick === "sima");
    await owner.api("approve", { id: ticket.id });
    await p.getByText("Общий", { exact: true }).waitFor();
    assert.equal(claims, 1);
    await q.getByText("Продолжить", { exact: true }).click();
    await q.getByText("В другой вкладке сменился профиль").waitFor();
    assert(!(await owner.sync()).tickets.some((t) => t.nick === "rita"));
    console.log(
      "PASS two tabs, delayed claim has one request, stale form cannot replace a session",
    );
  } finally {
    await ctx.close();
  }
}
async function guards() {
  const a = await new Client().join("Сева", "seva");
  const b = await new Client().join("Зоя", "zoe");
  const file = await b.upload("general", "sample.txt", "test");
  await b.send("Вложение", "general", { file });
  const headers = { ...b.headers, "X-XCN-Device": a.device };
  const stale = new Client();
  stale.headers = headers;
  await stale.api("sync", {}, 401);
  await stale.api("prefs", { key: "theme", value: 2 }, 401);
  await stale.api("logout", {}, 401);
  const upload = await fetch(url + "/api/v1/upload?room=general&name=demo", {
    method: "POST",
    headers,
    body: "draft",
  });
  assert.equal(upload.status, 401);
  const res = await fetch(
    url + "/api/v1/file/" + file + "?device=" + a.device,
    { headers: b.headers },
  );
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("X-XCN-Session"), "changed");
  const ws = new WebSocket(
    url.replace("http", "ws") + "/ws?device=" + a.device,
    { headers: b.headers },
  );
  await new Promise((resolve, reject) => {
    ws.on("open", () => {
      ws.close();
      reject(new Error("Socket was opened with the wrong session"));
    });
    ws.once("error", (e) => (/401/.test(e.message) ? resolve() : reject(e)));
  });
  assert.equal((await b.sync()).settings.theme, undefined);
  const live = await fetch(
    url + "/api/v1/file/" + file + "?device=" + b.device,
    { headers: b.headers },
  );
  assert.equal(await live.text(), "test");
  console.log(
    "PASS requests from stale tab cannot change or log out replacement session",
  );
}
try {
  await start();
  for (const platform of ["web", "ios"]) {
    const browser =
      platform === "ios"
        ? await webkit.launch()
        : await chromium.launch({
            channel: "chrome",
            args: ["--no-proxy-server"],
          });
    try {
      await test(browser, platform);
      if (platform === "web") await twoTabs(browser);
    } finally {
      await browser.close();
    }
  }
  await guards();
} finally {
  await clean();
}
