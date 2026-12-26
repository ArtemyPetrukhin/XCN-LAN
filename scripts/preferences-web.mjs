import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, node } from "./fixture.mjs";

async function run(browser, mobile) {
  const name = mobile ? "phone" : "desktop";
  const me = await new Client().join("Оля", "olya_" + name);
  const remote = await new Client().join("", "olya_" + name, true, me);
  const page = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 375, height: 705 }
      : { width: 1130, height: 725 },
  });
  page.setDefaultTimeout(5500);
  await page.context().addCookies([
    {
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
      url,
    },
  ]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const typing = page.getByRole("switch", { name: "Показывать «печатает…»" });
  await page.goto(url);
  await page.locator("nav").getByText("Настройки", { exact: true }).click();
  await page.getByText("Конфиденциальность", { exact: true }).click();
  await typing.waitFor();
  assert(await typing.isChecked());
  let pauseSync = false,
    release;
  const barrier = new Promise((r) => (release = r));
  const intercept = async (route) => {
    const { op, key } = route.request().postDataJSON();
    if (op === "prefs" && key === "typing") {
      pauseSync = true;
      return route.fulfill({
        status: 503,
        json: { error: "Сохранение отклонено" },
      });
    }
    if (pauseSync && op === "sync") await barrier;
    await route.continue();
  };
  await page.route("**/api/v1", intercept);
  try {
    await typing.click();
    await page.getByText(/Сохранение отклонено/).waitFor();
    assert(
      await typing.isChecked(),
      "ошибка настройки скрыла активный показ набора",
    );
    assert.equal((await remote.sync()).settings.typing, undefined);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  console.log("PASS", name, "privacy switch rolls back with sync delayed");
  const waitChecked = async (v) => {
    for (let i = 0; i < 50; i++) {
      if ((await typing.isChecked()) === v) return;
      await page.waitForTimeout(50);
    }
    assert.fail("stale privacy toggle");
  };
  await typing.click();
  for (
    let i = 0;
    i < 40 && (await remote.sync()).settings.typing !== false;
    i++
  )
    await page.waitForTimeout(75);
  assert.equal((await remote.sync()).settings.typing, false);
  await remote.api("prefs", { key: "typing", value: true });
  await waitChecked(true);
  let open, arrive;
  const gated = new Promise((r) => (open = r));
  const waiting = new Promise((r) => (arrive = r));
  let sent = 0;
  const delay = async (route) => {
    const body = route.request().postDataJSON();
    if (body.op === "prefs" && body.key === "typing" && ++sent === 1) {
      arrive();
      await gated;
      return route.fulfill({
        status: 503,
        json: { error: "Первая правка отклонена" },
      });
    }
    return route.continue();
  };
  await page.route("**/api/v1", delay);
  try {
    await typing.click();
    await Promise.race([waiting, page.waitForTimeout(2300)]);
    assert.equal(sent, 1);
    await typing.click();
    await typing.click();
  } finally {
    open();
  }
  for (
    let i = 0;
    i < 40 && (await remote.sync()).settings.typing !== false;
    i++
  )
    await page.waitForTimeout(75);
  assert.equal((await remote.sync()).settings.typing, false);
  assert.equal(sent, 2);
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await page.locator("nav").getByText("Настройки", { exact: true }).click();
  await page.getByText("Конфиденциальность", { exact: true }).click();
  await waitChecked(false);
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    name,
    "remote setting visible, repeated switch coalesces without losing the final choice",
  );
  const snapshot = await me.sync();
  let startFirst, releaseFirst, startNext, releaseNext;
  const first = new Promise((r) => (startFirst = r));
  const sendFirst = new Promise((r) => (releaseFirst = r));
  const next = new Promise((r) => (startNext = r));
  const sendNext = new Promise((r) => (releaseNext = r));
  let count = 0;
  await page.route("**/api/v1", async (route) => {
    if (route.request().postDataJSON().op === "sync") {
      if (++count === 1) {
        startFirst();
        await sendFirst;
        return route.fulfill({ json: snapshot });
      }
      startNext();
      await sendNext;
    }
    return route.continue();
  });
  try {
    await remote.api("prefs", { key: "sound", value: false });
    await Promise.race([first, page.waitForTimeout(2800)]);
    assert.equal(count, 1);
    const confirmed = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1") &&
        r.request().postDataJSON().op === "prefs" &&
        r.status() === 200,
    );
    await typing.click();
    await (await confirmed).finished();
    await page.waitForTimeout(80);
    assert.equal((await remote.sync()).settings.typing, true);
    releaseFirst();
    await Promise.race([next, page.waitForTimeout(2800)]);
    assert(count > 1, "no fresh sync");
    assert(await typing.isChecked(), "delayed sync reversed the saved setting");
  } finally {
    releaseFirst();
    releaseNext();
    await page.unrouteAll({ behavior: "wait" });
  }
  await waitChecked(true);
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    name,
    "delayed profile snapshot never reverses confirmed setting",
  );
  await page.close();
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
