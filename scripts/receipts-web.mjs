import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { start, owner, Client, url, clean } from "./fixture.mjs";
import { chromium, webkit } from "playwright";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function check(browser, mobile) {
  const nick = mobile ? "lisam" : "lisad";
  const me = await new Client().join("Лиза", nick);
  const linked = await new Client().join("", nick, true, me);
  const { id: room } = await owner.api("chat", {
    title: "Костёр",
    ids: [me.uid],
  });
  const root = (await owner.send("У окна есть розетка?", room)).seq;
  const send = async (text, extra = {}) =>
    (await owner.send(text, room, { thread: root, ...extra })).seq;
  const status = async () =>
    (await linked.sync()).rooms.find((r) => r.id === room).discussions[root];
  const until = async (ok) => {
    for (let tries = 0; tries < 120; tries++) {
      if (await ok()) return;
      await wait(35);
    }
    throw new Error("No receipt " + JSON.stringify(await status()));
  };
  const seen = (seq) => until(async () => (await status())?.seen === seq);
  const file = await owner.upload(
    room,
    "Розетка.png",
    readFileSync(process.env.SAMPLE),
  );
  const picture = await send("Слева", { file });
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 375, height: 690 }
      : { width: 1110, height: 780 },
  });
  const [name, value] = me.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7000);
  const box = page.locator(".threadView .messages");
  const view = (seq) => box.locator("#m" + seq).waitFor();
  const open = () => page.locator(".threadButton").click();
  const attempts = new Map();
  const calls = (seq) => attempts.get(seq) || [];
  let mode = "ok";
  try {
    await page.goto(url);
    await page
      .locator("aside .chat")
      .getByText("Костёр", { exact: true })
      .click();
    await open();
    await view(picture);
    await seen(picture);
    await page.route("**/api/v1", async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "ack" && data.read && data.room === room) {
        const times = calls(data.seq);
        times.push(Date.now());
        attempts.set(data.seq, times);
        if (mode === "network" && times.length === 1) return route.abort();
        if (mode === "server" && times.length <= 2)
          return route.fulfill({ status: 503, json: { error: "Занято" } });
        if (mode === "lost" && times.length === 1) {
          assert((await route.fetch()).ok());
          return route.abort();
        }
      }
      return route.continue();
    });
    mode = "network";
    const first = await send("Зарядка у меня");
    await view(first);
    await until(() => calls(first).length > 0);
    const composer = page.getByPlaceholder("Комментарий", { exact: true });
    await composer.fill("Спасибо, подойду");
    await seen(first);
    assert.equal(calls(first).length, 2);
    assert(calls(first)[1] - calls(first)[0] >= 360);
    mode = "server";
    const second = await send("Могу поделиться");
    await view(second);
    await seen(second);
    assert.equal(calls(second).length, 3);
    assert(calls(second)[2] - calls(second)[1] >= 735);
    mode = "network";
    const away = await send("Спрошу у входа");
    await view(away);
    await until(() => calls(away).length > 0);
    await page.evaluate(() =>
      Object.defineProperty(document, "hasFocus", {
        configurable: true,
        value: () => false,
      }),
    );
    await wait(580);
    assert.equal(calls(away).length, 1);
    assert.equal((await status()).seen, second);
    await page.evaluate(() => {
      delete document.hasFocus;
      window.dispatchEvent(new Event("focus"));
    });
    await seen(away);
    assert.equal(calls(away).length, 2);
    console.log(
      "PASS",
      nick,
      "single retry after transport loss, 503 backoff, focus and preserved typing",
    );
    mode = "ok";
    await box.locator(".photo").click();
    const viewer = page.locator(".photoViewer");
    await viewer.waitFor();
    const under = await send("Есть переходник?");
    await view(under);
    await wait(500);
    assert.equal(calls(under).length, 0);
    assert.equal((await status()).seen, away);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    await seen(under);
    assert.equal(calls(under).length, 1);
    mode = "network";
    const exit = await send("Нашёл");
    await view(exit);
    await until(() => calls(exit).length === 1);
    await button(page, "Назад к чату").click();
    await box.waitFor({ state: "detached" });
    await wait(590);
    assert.equal(calls(exit).length, 1);
    assert.equal((await status()).seen, under);
    await open();
    await view(exit);
    await seen(exit);
    assert.equal(await composer.inputValue(), "Спасибо, подойду");
    const obsolete = await send("Держу место");
    await view(obsolete);
    await until(() => calls(obsolete).length === 1);
    mode = "ok";
    const newest = await send("Приходи");
    await view(newest);
    await seen(newest);
    await wait(580);
    assert.equal(calls(obsolete).length, 1);
    assert.equal(calls(newest).length, 1);
    mode = "lost";
    const lost = await send("Открыл дверь");
    await seen(lost);
    await wait(600);
    assert.equal(calls(lost).length, 1);
    mode = "ok";
    await button(page, "Добавить").click();
    const modal = page.getByRole("dialog");
    await modal.waitFor();
    const covered = await send("Выбирайте столик");
    await view(covered);
    await wait(450);
    assert.equal(calls(covered).length, 0);
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await seen(covered);
    let filler;
    for (let n = 1; n <= 27; n++) filler = await send("Список " + n + " из 27");
    await seen(filler);
    mode = "network";
    const awayFromEnd = await send("До встречи!");
    await until(() => calls(awayFromEnd).length === 1);
    await box.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForFunction(() => {
      const box = document.querySelector(".threadView .messages");
      return box.scrollHeight - box.clientHeight - box.scrollTop > 200;
    });
    await wait(600);
    assert.equal(calls(awayFromEnd).length, 1);
    assert.equal((await status()).seen, filler);
    await box.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await seen(awayFromEnd);
    assert.equal(calls(awayFromEnd).length, 2);
    console.log(
      "PASS",
      nick,
      "menu and scroll away before retry, then visible after scrolling back",
    );
    assert.equal(await composer.inputValue(), "Спасибо, подойду");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      nick,
      "photo covers thread, return, close while waiting, newer comment and dropped response",
    );
  } finally {
    await page.close();
  }
}
let browser;
try {
  await start();
  for (const mobile of [false, true]) {
    browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    await check(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
