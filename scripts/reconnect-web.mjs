import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, owner, node, url } from "./fixture.mjs";

async function run(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Соня " + id, "sonya_" + id);
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1200, height: 800 },
    hasTouch: mobile,
    isMobile: mobile,
  });
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let connections = 0;
  page.on("websocket", () => connections++);
  await page.context().addCookies([
    {
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      url,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(url);
  await page.getByText("Общий", { exact: true }).click();
  const notice = page.locator("main > .notice");
  const connected = () => notice.waitFor({ state: "hidden" });
  const delivered = (text) =>
    page
      .locator("article .body")
      .getByText(text, { exact: true })
      .waitFor({ timeout: 3700 });
  const field = page.getByPlaceholder("Сообщение", { exact: true });
  const send = async (text) => {
    await field.fill(text);
    await page.getByRole("button", { name: "Отправить", exact: true }).click();
  };
  await field.waitFor();
  await connected();
  const reconnect = async () => {
    const started = page.waitForEvent("websocket");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await started;
    await connected();
  };

  // Block exactly one request. Other requests use the real fixture. The
  // delayed response must neither block nor disconnect a newer connection.
  let armed;
  const sends = [];
  await page.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op === "send") sends.push(data);
    if (armed?.op !== data.op) return route.continue();
    const gate = armed;
    armed = undefined;
    if (gate.commit) await route.fetch();
    gate.observed();
    await gate.resume;
    try {
      await route.abort("failed");
    } catch {
      /* already aborted by client */
    }
  });
  function hold(op, commit) {
    let release, observed;
    const wait = new Promise((r, reject) => {
      const timer = setTimeout(
        () => reject(Error("Missing request " + op)),
        7500,
      );
      observed = () => {
        clearTimeout(timer);
        r();
      };
    });
    const resume = new Promise((r) => {
      release = r;
    });
    armed = { op, commit, observed, resume };
    return { release, wait };
  }

  for (const commit of [true, false]) {
    const one =
      id + " · " + (commit ? "Ответ потерялся" : "Не дошло до сервера");
    const two = one + " · продолжение";
    const gate = hold("send", commit);
    try {
      await send(one);
      await gate.wait;
      await reconnect();
      await send(two);
      await delivered(two);
      await delivered(one);
      await page
        .locator(".pending")
        .waitFor({ state: "hidden", timeout: 2200 });
      const seen = (await owner.sync()).messages.filter((m) =>
        [one, two].includes(m.text),
      );
      assert.deepEqual(
        seen.sort((a, b) => a.seq - b.seq).map((m) => m.text),
        [one, two],
      );
      assert.deepEqual(
        (await page.locator("article .body").allTextContents()).filter(
          (t) => t === one || t === two,
        ),
        [one, two],
      );
      assert.equal(
        new Set(sends.filter((s) => s.text === one).map((s) => s.cid)).size,
        1,
      );
    } finally {
      gate.release();
    }
    const after = connections;
    await page.waitForTimeout(220);
    assert(await notice.isHidden(), "stale request closed the new connection");
    assert.equal(after, connections);
    console.log(
      "PASS",
      id,
      commit ? "lost HTTP acknowledgement" : "interruption before commit",
      "ordered once-only delivery without waiting on old request",
    );
  }
  const held = hold("sync", true);
  try {
    await owner.send("До переподключения " + id);
    await held.wait;
    await reconnect();
    const incoming = "После подключения " + id;
    await owner.send(incoming);
    await delivered(incoming);
  } finally {
    held.release();
  }
  await connected();
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    id,
    "stalled sync does not block incoming messages after reconnect",
  );
  const parked = "После возврата из истории " + id;
  const gate = hold("send", false);
  try {
    await send(parked);
    await gate.wait;
    await page.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent("pagehide", { persisted: true }),
      ),
    );
    const restored = page.waitForEvent("websocket");
    await page.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      ),
    );
    await restored;
    await delivered(parked);
    const rows = (await owner.sync()).messages.filter((m) => m.text === parked);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].cid, sends.find((m) => m.text === parked).cid);
  } finally {
    gate.release();
  }
  console.log(
    "PASS",
    id,
    "suspended page restores socket and interrupted outbox once",
  );
  const before = connections;
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++)
      document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(260);
  assert.equal(
    connections,
    before,
    "rapid tab changes unnecessarily replaced a healthy socket",
  );
  if (mobile) await page.setViewportSize({ width: 320, height: 568 });
  const peer = await owner.connect();
  const { id: direct } = await me.api("chat", { ids: [owner.uid] });
  await owner.send("Я на месте. Ты здесь?", direct);
  if (mobile)
    await page.getByRole("button", { name: "Назад", exact: true }).click();
  await page.locator("aside .chat").getByText("Вера", { exact: true }).click();
  const status = page.locator(".dialog .identity small");
  await status.filter({ hasText: /^В сети$/ }).waitFor();
  assert.equal(
    await page.locator(".tip").filter({ hasText: "Вера" }).count(),
    0,
  );
  let unavailable = true;
  await page.route("**/health", (route) =>
    unavailable ? route.abort() : route.continue(),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  const delayed = id + " · отправить при подключении";
  await send(delayed);
  const banner = page.locator("main > .connectionBar");
  await banner.getByText("В очереди 1", { exact: true }).waitFor();
  await banner.getByText(/Повтор через/).waitFor();
  assert.equal(await status.textContent(), "Статус неизвестен");
  assert.equal(await page.locator("aside .portrait.online").count(), 0);
  assert(
    await banner.evaluate(
      (e) => e.scrollWidth <= e.clientWidth + 1 && e.clientHeight <= 53,
    ),
  );
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-network.png",
    });
  await page.locator(".pending").filter({ hasText: delayed }).click();
  unavailable = false;
  await page
    .getByRole("button", { name: "Повторить отправку", exact: true })
    .click();
  await delivered(delayed);
  await connected();
  await status.filter({ hasText: /^В сети$/ }).waitFor();
  peer.close();
  await status.filter({ hasText: /^Не в сети$/ }).waitFor();
  const sent = (await owner.sync()).messages.filter((m) => m.text === delayed);
  assert.equal(sent.length, 1);
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    id,
    "foreground resume, retry countdown and manual reconnect from queued message",
  );
}

try {
  await start();
  for (const mobile of [false, true]) {
    const browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    try {
      await run(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
