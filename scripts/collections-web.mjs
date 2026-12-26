import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, url, Client } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function check(browser, mobile) {
  const key = mobile ? "phone" : "desktop";
  const a = await new Client().join("Валерия", "shelf_" + key);
  const b = await new Client().join("", "shelf_" + key, true, a);
  const room = a.uid;
  const old = await a.send("Прогулка вдоль озера", room);
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1152, height: 750 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(6800);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const calls = [];
  await page.route("**/api/v1", async (route) => {
    const d = route.request().postDataJSON();
    if (d.op === "manageCollection") {
      calls.push(d);
      if (calls.length === 1) {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        if (mobile) return route.fulfill({ response, body: "{" });
        return route.abort("failed");
      }
    }
    return route.continue();
  });
  const item = page.locator("#m" + old.seq);
  const draft = page.locator(".compose textarea");
  const form = page.locator("form.collectionEditor");
  const tray = page.locator(".overlay");
  const edit = (label) => button(tray, "Изменить подборку «" + label + "»");
  const show = () => button(page, "Подборки").click();
  const input = form.getByRole("textbox");
  const title = (label) =>
    page.locator(".savedTitle").getByText(label, { exact: true });
  const closed = () => tray.waitFor({ state: "hidden" });
  const capture = async (name) => {
    const size = await tray.evaluate(
      (el) =>
        el.scrollWidth <= window.innerWidth + 1 &&
        el.querySelectorAll("button").length > 0,
    );
    assert(size, "overflow " + name);
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + key + "-collection-" + name + ".png",
        animations: "disabled",
      });
  };
  try {
    await page.goto(url);
    await page.locator("nav").getByText("Избранное").click();
    await item.waitFor();
    await draft.fill("Заехать за палаткой");
    await item
      .getByText("Прогулка вдоль озера", { exact: true })
      .click({ button: "right" });
    await button(page, "В подборку").click();
    await button(tray, "Новая подборка").click();
    await input.fill("Все записи");
    assert(await button(form, "Создать").isDisabled());
    await input.fill("  Выходные  ");
    await capture("create");
    await button(form, "Создать").click();
    await closed();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    await show();
    const entry = tray
      .locator(".collectionLine .row")
      .filter({ hasText: "Выходные" });
    await entry.waitFor();
    assert.equal(await entry.textContent(), "Выходные1");
    await entry.click();
    await title("Выходные").waitFor();
    await item.waitFor();
    await show();
    await edit("Выходные").click();
    assert.equal(await input.inputValue(), "Выходные");
    await input.fill("Идеи для поездки");
    await capture("edit");
    await input.press("Enter");
    await closed();
    await title("Идеи для поездки").waitFor();
    await item.waitFor();
    await show();
    await edit("Идеи для поездки").click();
    await button(form, "Удалить подборку").click();
    await b.api("manageCollection", {
      room,
      mode: "create",
      title: "Книги",
      cid: crypto.randomUUID(),
    });
    await form
      .getByRole("alert")
      .getByText(/изменились на другом/)
      .waitFor();
    assert(await button(form, "Удалить").isDisabled());
    await button(form, "Отмена").click();
    await button(form, "Отмена").click();
    await closed();
    await show();
    await edit("Книги").waitFor();
    await capture("list");
    await edit("Идеи для поездки").click();
    await input.fill("книги");
    assert(await button(form, "Сохранить").isDisabled());
    await button(form, "Удалить подборку").click();
    await capture("remove");
    assert.equal(
      await button(form, "Удалить").evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      ),
      "rgb(184, 38, 56)",
    );
    await button(form, "Удалить").click();
    await closed();
    await title("Идеи для поездки").waitFor({ state: "detached" });
    await item.waitFor();
    await show();
    await edit("Книги").waitFor();
    assert.equal(await edit("Идеи для поездки").count(), 0);
    assert.equal(await draft.inputValue(), "Заехать за палаткой");
    assert.equal(calls.length, 4);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      key,
      "created from menu, lost reply, rename, conflict with another device, removal keeps note and draft",
    );
  } catch (error) {
    console.log((await page.locator("body").innerText()).slice(-950));
    throw error;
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
