import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, url, Client, owner } from "./fixture.mjs";

const btn = (root, name) => root.getByRole("button", { name, exact: true });

async function check(browser, mobile) {
  const id = mobile ? "mobile" : "desktop",
    title = "Суббота · " + id;
  const peer = await new Client().join("Алёна Ремезова", "alyona_" + id);
  const { id: room } = await owner.api("chat", { title, ids: [peer.uid] });
  const { seq: thread } = await owner.send("Летний маршрут", room);
  const { seq: comment } = await peer.send(
    "Подтвердили причал номер четыре",
    room,
    { thread },
  );
  const timeline = [];
  for (let i = 0; i < 125; i++)
    timeline.push(
      (await owner.send("Суббота, причал номер " + (i + 1), room)).seq,
    );
  const { seq: link } = await owner.send(
    "@alyona_" + id + " карта https://example.org/boat",
    room,
  );
  await owner.send("До встречи!", room, { thread });
  const saved = await peer.api("save", {
    cid: crypto.randomUUID(),
    room: peer.uid,
    seq: link,
    collection: "На воде",
  });
  await peer.api("prefs", { key: "collections", value: ["На воде"] });
  for (let i = 0; i < 64; i++) await peer.send("Заметка " + i, peer.uid);
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1150, height: 736 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const [name, value] = peer.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (suffix) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-search" + suffix + ".png",
        animations: "disabled",
      });
  };
  const menu = page.locator(".conversationFind");
  const box = page.locator(".messages");
  const search = menu.getByRole("searchbox");
  const selected = (seq) => box.locator("#m" + seq + '[aria-current="true"]');
  const input = page.locator(".compose textarea");
  const by = menu.getByLabel("Автор сообщения");
  const category = menu.getByLabel("Тип сообщения");
  let release;
  try {
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    const clearMain = btn(page, "Отметить ленту прочитанной");
    await clearMain.click();
    await clearMain.waitFor({ state: "detached" });
    await input.fill("Незавершённая заметка");
    await box.evaluate((el) => (el.scrollTop = 264));
    await page.waitForTimeout(140);
    const original = await box.evaluate((el) => el.scrollTop);
    assert(original > 0);
    if (mobile) await btn(page, "Найти в переписке").click();
    else await page.keyboard.press("Control+f");
    await search.fill("ПРИчал");
    await selected(timeline.at(-1)).waitFor();
    assert.equal(await box.locator("article").count(), 100);
    assert.equal(await box.locator(".threadSearchLink").count(), 0);
    await search.press("Enter");
    await selected(timeline.at(-2)).waitFor();
    await search.press("Shift+Enter");
    await selected(timeline.at(-1)).waitFor();
    await page.keyboard.press("Control+g");
    await selected(timeline.at(-2)).waitFor();
    await page.keyboard.press("Control+Shift+g");
    await selected(timeline.at(-1)).waitFor();
    await shot("");
    const originalSize = page.viewportSize();
    await page.setViewportSize(
      mobile ? { width: 320, height: 270 } : { width: 875, height: 420 },
    );
    await page.waitForFunction(() => {
      const box = document.querySelector(".messages")?.getBoundingClientRect();
      const hit = document
        .querySelector(".messages [aria-current=true]")
        ?.getBoundingClientRect();
      return (
        box && hit && hit.top >= box.top - 1 && hit.bottom <= box.bottom + 1
      );
    });
    await page.setViewportSize(originalSize);
    assert(
      await page
        .locator(".dialog")
        .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    );
    await btn(
      page,
      mobile ? "На страницу раньше" : "Результаты раньше",
    ).click();
    await selected(timeline[24]).waitFor();
    assert.equal(await box.locator("article").count(), 25);
    assert.equal(await box.locator(".threadSearchLink").count(), 1);
    await btn(page, mobile ? "На страницу новее" : "Результаты новее").click();
    await selected(timeline.at(-1)).waitFor();
    await by.selectOption(peer.uid);
    await selected(comment).waitFor();
    assert.equal(await box.locator("article").count(), 0);
    await by.selectOption("");
    await category.selectOption("comments");
    await selected(comment).waitFor();
    await search.fill("");
    await category.selectOption("mentioned");
    await selected(link).waitFor();
    await shot("-mention");
    await category.selectOption("links");
    await selected(link).waitFor();
    assert.equal(await box.locator("article").count(), 1);
    await btn(menu, "Закрыть поиск").click();
    await menu.waitFor({ state: "hidden" });
    await page.waitForTimeout(200);
    assert.equal(await input.inputValue(), "Незавершённая заметка");
    const after = await box.evaluate((el) => el.scrollTop);
    assert(
      Math.abs(original - after) < 3,
      "Scroll changed " + original + " -> " + after,
    );
    console.log(
      "PASS",
      id,
      "126 matches, author and type filters, keyboard navigation, draft and scroll restoration",
    );

    await btn(page, "Найти в переписке").click();
    let held;
    const intercepted = new Promise((resolve) => (held = resolve));
    const gate = new Promise((resolve) => (release = resolve));
    await page.evaluate(() => {
      const send = window.fetch;
      window.fetch = (url, init) => {
        if (
          typeof init?.body === "string" &&
          init.body.includes('"query":"Летний"')
        ) {
          init.signal?.addEventListener("abort", () => {
            window.abortedSearch = true;
          });
        }
        return send(url, init);
      };
    });
    let fail = true;
    await page.route("**/api/v1", async (route) => {
      const data = route.request().postDataJSON();
      if (data?.op === "search" && data.query === "Летний") {
        const response = await route.fetch();
        held();
        await gate;
        return route.fulfill({ response }).catch(() => {});
      }
      if (data?.op === "search" && data.query === "карта" && fail) {
        fail = false;
        return route.fulfill({
          status: 503,
          json: { error: "Поиск временно недоступен" },
        });
      }
      return route.continue();
    });
    await search.fill("Летний");
    await Promise.race([
      intercepted,
      page.waitForTimeout(3500).then(() => {
        throw Error("missing search");
      }),
    ]);
    await search.fill("карта");
    await page.waitForFunction(() => window.abortedSearch === true);
    await btn(page, "Повторить поиск").click();
    await selected(link).waitFor();
    release();
    await page.waitForTimeout(390);
    assert.equal(await selected(link).count(), 1);
    await search.fill("невозможное сочетание");
    await page.getByText("Ничего не найдено", { exact: true }).waitFor();
    await search.fill("подтвердили");
    await selected(comment).click();
    await page.locator(".threadRoot").waitFor();
    await input.fill("Ответ в ветке");
    await btn(page, "Найти в переписке").click();
    await page.getByPlaceholder("Поиск в ветке").fill("причал");
    await selected(comment).waitFor();
    assert.equal(await box.locator("article").count(), 1);
    await shot("-thread");
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 280 });
      await search.focus();
      await page.waitForTimeout(200);
      await shot("-keyboard");
      const available = await box.evaluate((el) => el.clientHeight);
      assert(available > 85, "Remaining space with keyboard: " + available);
      await page.setViewportSize({ width: 320, height: 568 });
    }
    await owner.send("Причал готов", room, { thread });
    await box.locator("article").nth(1).waitFor();
    await by.selectOption(peer.uid);
    await selected(comment).waitFor();
    await peer.api("delete", { room, seq: comment });
    await page.getByText("Ничего не найдено", { exact: true }).waitFor();
    await btn(menu, "Закрыть поиск").click();
    assert.equal(await input.inputValue(), "Ответ в ветке");
    await btn(page, "Назад к чату").click();
    await page.getByPlaceholder("Сообщение", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "Незавершённая заметка");
    if (mobile) await btn(page, "Назад").click();
    await page.locator("nav").getByText("Избранное").click();
    await btn(page.locator(".dialog .chips"), "Ссылки").click();
    await selected(saved.seq).waitFor();
    await btn(page, "Найти в переписке").click();
    await btn(menu, "Закрыть поиск").click();
    await selected(saved.seq).waitFor();
    await btn(page.locator(".dialog .chips"), "Все").click();
    await btn(page, "Подборки").click();
    await page
      .locator(".overlay")
      .getByText("На воде", { exact: true })
      .click();
    await selected(saved.seq).waitFor();
    await btn(page, "Найти в переписке").click();
    await search.fill("Заметка");
    await page.getByText("Ничего не найдено", { exact: true }).waitFor();
    await btn(menu, "Закрыть поиск").click();
    await selected(saved.seq).waitFor();
    if (mobile) await btn(page, "Назад").click();
    await page.locator("nav").getByText("Чаты", { exact: true }).click();
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await btn(page, "Найти в переписке").click();
    await category.selectOption("links");
    await selected(link).waitFor();
    const report = async () =>
      (await owner.sync()).rooms
        .find((r) => r.id === room)
        .people.find((p) => p.uid === peer.uid);
    const later = await owner.send("Договорились. Тогда до встречи!", room);
    for (let i = 0; i < 55 && (await report()).got < later.seq; i++)
      await page.waitForTimeout(80);
    assert((await report()).got >= later.seq);
    await page.waitForTimeout(350);
    assert(
      (await report()).seen < later.seq,
      "filtered incoming row marked read",
    );
    await btn(menu, "Закрыть поиск").click();
    await box.locator("#m" + later.seq).waitFor();
    for (let i = 0; i < 55 && (await report()).seen < later.seq; i++)
      await page.waitForTimeout(80);
    assert(
      (await report()).seen >= later.seq,
      "visible incoming row still unread",
    );
    await btn(page, "Найти в переписке").click();
    await category.selectOption("links");
    await selected(link).waitFor();
    await owner.api("member", { room, id: peer.uid, role: "remove" });
    await menu.waitFor({ state: "detached" });
    assert.equal(await page.locator("#m" + link).count(), 0);
    console.log(
      "PASS",
      id,
      "hidden messages stay unread until search ends, membership revocation closes results",
    );
    console.log(
      "PASS",
      id,
      "saved link older than initial history, collection after closing search",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "stale reply, retry, old comment, scoped thread, live update and deletion",
    );
  } catch (e) {
    await shot("-failed");
    console.log(
      await menu.innerText({ timeout: 400 }).catch(() => "No search panel"),
      errors,
    );
    throw e;
  } finally {
    release?.();
    await page.close();
  }
}
let browser;
try {
  await start();
  await owner.sync();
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
