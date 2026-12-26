import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, owner } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const device = mobile ? "phone" : "desktop";
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1180, height: 810 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  let mode = "offline",
    claims = 0,
    attempts = 0,
    key = "",
    blocked;
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route("**/api/v1", async (route) => {
    const op = route.request().postDataJSON().op;
    if (op === "join") {
      const response = await route.fetch();
      const json = await response.json();
      key = json.key;
      if (mode === "old") {
        delete json.canCancel;
        delete json.expiresIn;
      }
      if (mode === "short") json.expiresIn = 2;
      return route.fulfill({ response, json });
    }
    if (op === "claim") {
      claims++;
      if (mode === "offline" && claims === 1) return route.abort("failed");
      if (mode === "hold") {
        const response = await route.fetch();
        blocked = true;
        await gate;
        return route.fulfill({ response });
      }
    }
    if (op === "cancelJoin") {
      attempts++;
      if (attempts === 1) {
        await route.fetch();
        return route.abort("failed");
      }
    }
    return route.continue();
  });
  await page.goto(url);
  const name = page.getByPlaceholder("Имя", { exact: true }),
    nick = page.getByPlaceholder("Ник", { exact: true }),
    code = page.locator(".login .code"),
    timer = page.getByRole("timer");
  await name.fill("Оксана");
  await nick.fill("oksana_" + device);
  const submit = async () => {
    await button(page, "Продолжить").click();
    await code.waitFor();
  };
  const cancel = button(page, "Отменить заявку");
  const tickets = async () => (await owner.sync()).tickets;
  await submit();
  assert.equal((await tickets())[0].code, await code.textContent());
  assert.match(await timer.innerText(), /2:5\d|3:00/);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page.screenshot({
    path: process.env.SHOTS + "/" + device + "-join-countdown.png",
  });
  await page.getByText(/Нет связи. Проверим/).waitFor();
  await page.getByText(/Нет связи. Проверим/).waitFor({ state: "hidden" });
  assert.equal(claims, 2);
  await cancel.click();
  await button(page, "Повторить отмену").waitFor();
  assert.equal((await tickets()).length, 0);
  await page.waitForTimeout(1470);
  assert.equal(claims, 2);
  await button(page, "Повторить отмену").click();
  await nick.waitFor();
  assert.equal(attempts, 2);
  assert.equal(await name.inputValue(), "Оксана");
  assert.equal(await nick.inputValue(), "oksana_" + device);
  console.log(
    "PASS",
    device,
    "countdown, transient loss, halted polling, lost cancellation response, retry and preserved inputs",
  );

  mode = "hold";
  await submit();
  for (let i = 0; i < 175 && !blocked; i++) await page.waitForTimeout(24);
  assert(blocked);
  await cancel.click();
  await button(page, "Отменяем…").waitFor();
  assert.equal(attempts, 2);
  release();
  await nick.waitFor();
  assert.equal((await tickets()).length, 0);
  assert.equal(attempts, 3);
  const guest = new Client();
  mode = "short";
  await submit();
  await name.waitFor();
  await guest.api("cancelJoin", { key });
  mode = "old";
  await submit();
  await page.getByText(/заявка останется/).waitFor();
  await button(page, "Назад").click();
  await name.waitFor();
  assert.equal(attempts, 3);
  assert.equal((await tickets()).length, 1);
  await guest.api("cancelJoin", { key });
  assert.deepEqual(errors, []);
  await page.close();
  console.log(
    "PASS",
    device,
    "pending claim resolved before cancellation, local deadline, explicit unsupported old host",
  );
}
try {
  await start();
  for (const [engine, options, mobile] of [
    [chromium, { channel: "chrome" }, false],
    [webkit, {}, true],
  ]) {
    const browser = await engine.launch(options);
    try {
      await run(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
