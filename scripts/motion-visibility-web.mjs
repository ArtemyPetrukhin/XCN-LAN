import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, webkit } from "playwright";
import { start, owner, clean, url, Client } from "./fixture.mjs";
const by = (page, name) => page.getByRole("button", { name, exact: true });
async function test(browser, mobile) {
  const title = mobile ? "phone" : "desktop";
  const a = await new Client().join("Алексей", "movement_" + title);
  const room = (await owner.api("chat", { title: "Лучи", ids: [a.uid] })).id;
  for (const [filename, bytes] of [
    ["Поле.png", readFileSync(process.env.SAMPLE)],
    ["Список.txt", Buffer.from("17:30 у театра")],
  ]) {
    const file = await owner.upload(room, filename, bytes);
    await owner.send("", room, { file });
  }
  const fx = { kind: "fireflies", amount: 8, interact: true, speed: 2 };
  await a.api("prefs", {
    key: "chatStyle",
    value: { background: "grove", motionFX: fx },
  });
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1270, height: 840 },
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  try {
    await page.goto(url);
    await page
      .locator("aside .chat")
      .getByText("Лучи", { exact: true })
      .click();
    const host = ".dialog > .liveWallpaper canvas";
    await page.waitForFunction(
      (sel) => Number(document.querySelector(sel)?.dataset.frame) >= 12,
      host,
    );
    const layer = await page.locator(host).elementHandle();
    const field = page.locator(".compose textarea");
    await field.fill("Соберёмся завтра");
    const frame = () =>
      layer.evaluate((c) => (c.isConnected ? Number(c.dataset.frame) : -1));
    async function pause(label, open, close, preview) {
      await open();
      await page.waitForTimeout(220);
      const first = await frame();
      assert(first > 0, label + " removed background or reset frame");
      if (preview) {
        await preview.waitFor();
        const start = await preview.getAttribute("data-frame");
        await page.waitForFunction(
          ([s, initial]) =>
            document.querySelector(s)?.dataset.frame !== initial,
          [".overlay .liveWallpaper canvas", start],
        );
      }
      await page.waitForTimeout(440);
      assert.equal(await frame(), first, label + " drew behind overlay");
      await close();
      for (let i = 0; i < 50 && (await frame()) === first; i++)
        await page.waitForTimeout(42);
      const next = await frame();
      assert(next >= 0 && next !== first, label + " remained paused");
      const elapsed = (next - first + 768) % 768;
      assert(elapsed < 24, label + " jumped to " + next + " from " + first);
      assert.equal(await field.inputValue(), "Соберёмся завтра");
      console.log("PASS", title, label, "paused at", first, "resumed at", next);
    }
    await pause(
      "photo",
      async () => {
        await page.locator(".messages .photo").first().click();
        await page.locator(".photoViewer img").first().waitFor();
      },
      async () => {
        await page.keyboard.press("Escape");
        await page.locator(".photoViewer").waitFor({ state: "detached" });
      },
    );
    await pause(
      "document",
      async () => {
        await by(page, "Читать · Список.txt").click();
        await page.locator(".readerContent").waitFor();
      },
      () => by(page, "Закрыть документ").click(),
    );
    await pause(
      "interactive preview",
      async () => {
        await by(page, "Добавить").click();
        await page
          .getByRole("dialog")
          .getByText("Оформление чата", { exact: true })
          .click();
        await page
          .getByRole("dialog")
          .getByRole("switch", {
            name: mobile ? "Отклик на касание" : "Отклик на курсор",
          })
          .waitFor({ state: "attached" });
      },
      () => by(page.getByRole("dialog"), "Готово").click(),
      page.locator(".overlay .liveWallpaper canvas"),
    );
    const visibility = (hidden) =>
      page.evaluate((hidden) => {
        if (hidden)
          Object.defineProperty(document, "hidden", {
            configurable: true,
            value: true,
          });
        else delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await pause(
      "hidden tab",
      () => visibility(true),
      () => visibility(false),
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator(host).waitFor({ state: "detached" });
    await by(page, "Добавить").click();
    const overlay = page.getByRole("dialog");
    await overlay.getByText("Оформление чата", { exact: true }).click();
    const reason = overlay.getByText(
      "В настройках устройства включено уменьшение движения.",
    );
    await reason.waitFor({ state: "attached" });
    assert.equal(await page.locator(".liveWallpaper").count(), 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await reason.waitFor({ state: "detached" });
    await by(overlay, "Готово").click();
    await page.waitForFunction(
      (sel) => Number(document.querySelector(sel)?.dataset.frame) >= 3,
      host,
    );
    assert.deepEqual(errors, []);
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
    await test(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
