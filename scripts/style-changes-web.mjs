import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, owner, clean, url } from "./fixture.mjs";
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const id = mobile ? "phone" : "desktop";
  const a = await new Client().join("Ира", "themes_" + id);
  const b = await new Client().join("", "themes_" + id, true, a);
  const other = (
    await a.api("chat", { title: "Выставка", ids: [(await owner.sync()).me] })
  ).id;
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1098, height: 720 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(6900);
  let release;
  const waiting = new Promise((resolve) => (release = resolve));
  const sent = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op === "prefs" && data.key === "chatStyle") {
      sent.push(data);
      if (sent.length === 1) await waiting;
    }
    return route.continue();
  });
  const panel = page.getByRole("dialog");
  const sync = async (test) => {
    for (let i = 0; i < 82; i++) {
      const style = (await a.sync()).settings.chatStyle;
      if (test(style)) return style;
      await page.waitForTimeout(74);
    }
    assert.fail("theme never reached server");
  };
  try {
    await page.goto(url);
    await page
      .locator("aside .chat")
      .getByText("Общий", { exact: true })
      .click();
    await button(page, "Добавить").click();
    await panel.getByText("Оформление чата", { exact: true }).click();
    const outgoing = page.waitForRequest(
      (r) =>
        r.url().endsWith("/api/v1") && r.postDataJSON().key === "chatStyle",
    );
    await button(panel.locator(".baseColors"), "Океан").click();
    await outgoing;
    await b.api("prefs", {
      key: "chatStyle",
      value: {
        font: "round",
        rooms: {
          [other]: { background: "forest" },
          general: { time: false, corners: 21 },
        },
      },
    });
    await button(panel, "Меньше").click();
    await button(panel, "Моно").click();
    release();
    const result = await sync((s) => s?.rooms?.general?.font === "mono");
    assert.deepEqual(result.rooms[other], { background: "forest" });
    assert.deepEqual(result.rooms.general, {
      time: false,
      corners: 21,
      background: "ocean",
      density: "tight",
      font: "mono",
    });
    assert.equal(result.font, "round");
    assert.equal(sent[0].styleChanges[0].values.background, "ocean");
    await page
      .locator(
        '.dialog[data-font="mono"][data-density="tight"][data-time="false"][data-background="ocean"]',
      )
      .waitFor();
    await button(panel, "Использовать общее оформление").click();
    const reset = await sync((s) => s?.rooms?.[other] && !s.rooms.general);
    assert.deepEqual(reset, {
      font: "round",
      rooms: { [other]: { background: "forest" } },
    });
    await page
      .locator('.dialog[data-font="round"][data-background="default"]')
      .waitFor();
    await button(panel, "Готово").click();
    await page.reload();
    await page
      .locator("aside .chat")
      .getByText("Выставка", { exact: true })
      .click();
    await page
      .locator('.dialog[data-font="round"][data-background="forest"]')
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "held send, linked update of three scopes, merged controls, single-room reset and reload",
    );
  } catch (e) {
    console.log((await page.locator("body").innerText()).slice(-480));
    throw e;
  } finally {
    release();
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
    await run(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
