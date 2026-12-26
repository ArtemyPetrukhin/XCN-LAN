import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, owner, Client, url } from "./fixture.mjs";

async function check(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Мила " + id, "mila_" + id);
  const title = "Сценарии " + id;
  const { id: room } = await owner.api("chat", { title, ids: [me.uid] });
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1080, height: 720 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const [name, value] = me.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(9000);
  const errors = [],
    sends = [];
  let rejectFile = false;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op === "send") {
      sends.push(data);
      if (rejectFile && data.file)
        return route.fulfill({
          status: 400,
          json: { error: "Ошибка публикации" },
        });
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
      if (window.delayUpload) {
        window.delayUpload = false;
        const load = this.onload;
        this.onload = (e) => {
          window.resumeUpload = () => load.call(this, e);
        };
      }
      return send.apply(this, args);
    };
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const field = page.locator(".compose textarea");
  const open = async () => {
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await field.waitFor();
    await page.locator("main > .notice").waitFor({ state: "hidden" });
  };
  const insert = async (text) => {
    await field.fill("");
    await field.focus();
    await page.keyboard.insertText(text);
    assert.equal(await field.inputValue(), text, "input lost part of the text");
  };
  const hasText = async (text) =>
    page.waitForFunction(
      (t) => document.querySelector(".compose textarea")?.value === t,
      text,
    );
  const delivered = async (test) => {
    for (let i = 0; i < 80; i++) {
      const found = (await owner.sync()).messages.find(
        (m) => m.room === room && test(m),
      );
      if (found) return found;
      await page.waitForTimeout(50);
    }
    assert.fail("not delivered");
  };
  await open();
  const emoji = "🌿".repeat(6100) + "КОНЕЦ";
  const sample = "До 📓 и после";
  await field.fill(sample);
  await field.evaluate((el) => el.setSelectionRange(3, 5));
  await page.keyboard.insertText(emoji);
  await hasText("До " + emoji + " и после");
  await field.press("Control+z");
  await hasText(sample);
  assert.deepEqual(
    await field.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [3, 5],
  );
  await page.keyboard.insertText(emoji);
  await btn("Отменить вставку").click();
  await hasText(sample);
  await field.fill("Тест ".repeat(1010) + "@ver");
  await page.getByRole("listbox").getByText("Вера", { exact: true }).click();
  assert((await field.inputValue()).endsWith("@vera "));
  console.log(
    "PASS",
    id,
    "undo reselects original emoji, button undo and mention after a long paste",
  );
  await insert(emoji);
  await btn("Отправить").click();
  await delivered((m) => m.text === emoji);
  const part = "🌿е́👩‍💻";
  const exact = part.repeat(2000);
  assert.equal(Array.from(exact).length, 12000);
  await insert(" " + exact + " ");
  assert.equal(await btn("Отправить .txt").count(), 0);
  assert(await btn("Отправить").isEnabled());
  await btn("Отправить").click();
  const full = await delivered((m) => m.text === exact);
  assert.equal(Array.from(full.text).length, 12000);
  console.log(
    "PASS",
    id,
    "non-BMP paste, grapheme sequences and 12000 scalar message intact",
  );
  const original = "План на четверг " + id;
  await insert(original);
  await btn("Отправить").click();
  const m = await delivered((m) => m.text === original);
  await page.locator("#m" + m.seq + " .body").waitFor();
  await field.press("ArrowUp");
  await hasText(original);
  const long =
    "  Короткий план съёмок на лето. 🌊\n\n".repeat(365) + "КОНЕЦ  \n";
  await field.fill(long);
  assert(await btn("Сохранить изменения").isDisabled());
  assert.equal(await btn("Отправить .txt").count(), 0);
  await btn("Скопировать").waitFor();
  await field.press("Control+Enter");
  assert.equal(await field.inputValue(), long);
  assert.equal((await delivered((x) => x.seq === m.seq)).text, original);
  await btn("Отмена").click();
  await hasText("");
  await insert(long);
  await field.press("Control+Enter");
  await page.waitForTimeout(135);
  assert.equal(sends.length, 3);
  assert(await btn("Отправить").isDisabled());
  assert(await btn("Отправить .txt").isEnabled());
  const fits = () =>
    page.locator(".messageLength").evaluate((el) => {
      const box = el.getBoundingClientRect();
      return (
        box.left >= 0 &&
        box.right <= innerWidth + 1 &&
        box.bottom <= innerHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 1
      );
    });
  assert(await fits());
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-long-text.png",
    });
  console.log(
    "PASS",
    id,
    "edit protected, Enter does not silently convert, counter and action fit",
  );
  await page.evaluate(() => (window.delayUpload = true));
  await btn("Отправить .txt").click();
  await page.waitForFunction(() => !!window.resumeUpload);
  await field.fill("Черновик поменялся");
  await field.fill(long);
  await page.evaluate(() => window.resumeUpload());
  const doc = await delivered((x) => x.filename?.endsWith(".txt"));
  assert.equal(await (await owner.file(doc.file)).text(), long);
  assert.equal(doc.text, "");
  assert(!("localText" in doc));
  await page.locator(".transferBar,.pending").waitFor({ state: "hidden" });
  assert.equal(
    await field.inputValue(),
    long,
    "a newer revision of the same text was cleared",
  );
  assert(!("localText" in sends.at(-1)));
  console.log(
    "PASS",
    id,
    "UTF-8 file preserves whitespace, latest retyped draft retained",
  );
  const huge = "Пятая сцена. Вечер.\n".repeat(7600) + "Финал. 🪶";
  assert(Buffer.byteLength(huge) > 256 * 1024);
  const beforeInsert = Date.now();
  await field.fill(huge);
  console.log(id, "7600 lines", Date.now() - beforeInsert, "ms");
  rejectFile = true;
  await btn("Отправить .txt").click();
  await page.locator(".pending.rejected").waitFor();
  await hasText("");
  const failed = sends.at(-1);
  assert(failed.file && !("localText" in failed) && failed.text === "");
  assert.equal(await (await me.file(failed.file)).text(), huge);
  await open();
  await page.locator(".pending.rejected").click();
  await btn("Копировать текст").waitFor();
  await btn("Вернуть в черновик").click();
  await hasText(huge);
  await open();
  await hasText(huge);
  assert.equal((await me.file(failed.file)).status, 403);
  rejectFile = false;
  await btn("Отправить .txt").click();
  const big = await delivered((x) => x.file && x.file !== doc.file);
  assert.equal(await (await owner.file(big.file)).text(), huge);
  await hasText("");
  assert.equal(
    (await owner.sync()).messages.filter((m) => m.room === room && m.file)
      .length,
    2,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    id,
    "document above JSON limit, rejected send restored across reload, re-send and single delivery",
  );
  await page.context().close();
}
try {
  await start();
  await owner.sync();
  for (const mobile of [false, true]) {
    const browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    try {
      await check(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
