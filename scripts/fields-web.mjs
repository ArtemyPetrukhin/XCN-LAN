import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, Client, clean, owner, url } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const frame = (p, kind) =>
  p.locator(
    '.liveWallpaper[data-motion-kind="' + kind + '"] canvas[data-frame]',
  );
const meter = (canvas) =>
  canvas.evaluate((el) => {
    const radius = Math.floor(Math.min(el.width, el.height) * 0.065);
    let data = el
      .getContext("2d")
      .getImageData(
        el.width / 2 - radius,
        el.height / 2 - radius,
        radius * 2,
        radius * 2,
      ).data;
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += data[i];
    return sum / (data.length / 4);
  });
const advance = async (canvas, frames) => {
  const next = await canvas.evaluate(async (el, frames) => {
    const initial = Number(el.dataset.frame);
    const start = performance.now();
    while (performance.now() - start < 6500) {
      const d = (Number(el.dataset.frame) - initial + 768) % 768;
      if (d >= frames && d < 600) return true;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return false;
  }, frames);
  assert(next, "Animation stuck");
};
async function run(browser, mobile) {
  const id = mobile ? "phone" : "desktop";
  const a = await new Client().join("Леся", "relief_" + id);
  const err = [];
  const p = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1160, height: 750 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  p.on("pageerror", (e) => err.push(e.message));
  p.setDefaultTimeout(7500);
  const panel = p.getByRole("dialog"),
    chat = p.locator(".dialog");
  const open = async () => {
    await button(p, "Добавить").click();
    await panel.getByText("Оформление чата", { exact: true }).click();
  };
  const snap = async (label) => {
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + id + "-fields-" + label + ".png",
      });
  };
  try {
    await owner.send("В полдень на пристани?");
    await p.goto(url);
    await p.locator("aside .chat").getByText("Общий", { exact: true }).click();
    for (const [preset, kind, label] of [
      ["Атлас", "relief", "Рельеф"],
      ["Бриз", "wind", "Ветер"],
    ]) {
      await open();
      const grid = panel.locator(".designPresets");
      await button(grid, preset).click();
      await advance(frame(panel, kind), 4);
      assert.equal(await grid.getByRole("button").count(), 12);
      assert.equal(await panel.locator(".motionChoices button").count(), 6);
      assert.equal(await panel.locator(".fieldPoster").count(), 4);
      assert.equal(await panel.locator(".liveWallpaper").count(), 1);
      assert.equal(
        await button(panel.locator(".motionChoices"), label).getAttribute(
          "aria-pressed",
        ),
        "true",
      );
      const fits = await panel.evaluate((box) =>
        [
          ...box.querySelectorAll(
            ".backgrounds.baseColors button,.motionChoices button,.motionTitle,.designPresets",
          ),
        ].every((node) => node.scrollWidth <= node.clientWidth + 1),
      );
      assert(fits, "overflow at " + id);
      await snap(kind + "-menu");
      await button(panel, "Готово").click();
      await panel.waitFor({ state: "hidden" });
      const layer = frame(chat, kind);
      await advance(layer, 4);
      const incoming = chat.locator("article:not(.own) > .content").first();
      const contrast = () =>
        incoming.evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.notEqual(await contrast(), "rgba(0, 0, 0, 0)");
      await snap(kind);
      const box = await layer.boundingBox();
      // Move within the message area. The backdrop must stay transparent to clicks.
      const dx = box.x + box.width / 2,
        dy = box.y + box.height / 2;
      await p.mouse.move(1, 1);
      await advance(layer, 18);
      const before = await meter(layer);
      await p.mouse.move(dx, dy);
      await advance(layer, 18);
      const after = await meter(layer);
      console.log(
        id,
        kind,
        "center alpha",
        before.toFixed(1),
        after.toFixed(1),
      );
      assert(after > before + 5);
      await a.api("prefs", { key: "theme", value: 0 });
      await p.locator('html[data-theme="light"]').waitFor();
      await advance(layer, 4);
      assert.notEqual(await contrast(), "rgba(0, 0, 0, 0)");
      await snap(kind + "-light");
      await a.api("prefs", { key: "theme", value: 1 });
      await p.locator('html[data-theme="dark"]').waitFor();
      await p.emulateMedia({ reducedMotion: "reduce" });
      await layer.waitFor({ state: "detached" });
      await p.emulateMedia({ reducedMotion: "no-preference" });
      await advance(layer, 3);
    }
    assert.deepEqual(err, []);
    console.log(
      "PASS",
      id,
      "two interactive presets, still posters, pointer response, themes and reduced motion",
    );
  } finally {
    await p.close();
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
    await run(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
