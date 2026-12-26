import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, owner, clean, url, Client } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function check(browser, mobile) {
  const key = mobile ? "phone" : "desktop";
  const a = await new Client().join("Леонид", "library_" + key);
  const linked = await new Client().join("", "library_" + key, true, a);
  const room = a.uid;
  await a.api("prefs", {
    key: "collections",
    value: ["Мысли", "Встречи", "Черновики"],
  });
  const old = await a.send("Выставка на Петровке в восемь", room, {
    collection: "Встречи",
  });
  await a.api("pin", { room, seq: old.seq, value: true });
  for (let i = 1; i <= 92; i++)
    await a.send("Запись " + i, room, { collection: i % 2 ? "Мысли" : "" });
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
  page.setDefaultTimeout(6700);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tray = page.locator(".overlay");
  const rows = tray.locator(".row");
  const main = page.locator(".messages");
  const item = main.locator("#m" + old.seq);
  const draft = page.locator(".compose textarea");
  const mark = button(page, "Закреплённые записи");
  const openList = () => button(page, "Подборки").click();
  const choose = async (label) => {
    await rows.getByText(label, { exact: true }).click();
    await tray.waitFor({ state: "hidden" });
  };
  const counts = async (total, ideas, dates) => {
    const texts = [
      "Все записи" + total,
      "Мысли" + ideas,
      "Встречи" + dates,
      "Черновики0",
    ];
    await page.waitForFunction((wanted) => {
      const entries = [...document.querySelectorAll(".overlay .row")];
      return wanted.every(
        (title, index) => entries[index]?.textContent === title,
      );
    }, texts);
  };
  const capture = async (name) => {
    const fit = await page.evaluate(() =>
      [
        document.body,
        document.documentElement,
        document.querySelector(".savedFilters"),
      ].every((e) => e.scrollWidth <= e.clientWidth + 1),
    );
    assert(fit, name + " overflow");
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + key + "-saved-" + name + ".png",
        animations: "disabled",
      });
  };
  try {
    await page.goto(url);
    await page.locator("nav").getByText("Избранное").click();
    await main.getByText("Запись 92", { exact: true }).waitFor();
    await draft.fill("Посмотреть расписание");
    assert.equal(await item.count(), 0);
    await mark.waitFor();
    await capture("pins");
    await mark.click();
    await item.waitFor();
    assert.equal(await main.locator("article").count(), 1);
    assert.equal(await mark.getAttribute("aria-pressed"), "true");
    await openList();
    await counts(93, 46, 1);
    await capture("counts");
    await choose("Встречи");
    await item.waitFor();
    await button(page, "Найти в переписке").click();
    const search = page.getByRole("searchbox", { name: "Поиск в избранном" });
    await search.fill("Петровке");
    await item.waitFor();
    await button(page, "Закрыть поиск").click();
    await item.waitFor();
    assert.equal(await mark.getAttribute("aria-pressed"), "true");
    assert.equal(await draft.inputValue(), "Посмотреть расписание");
    await page
      .locator(".savedTitle")
      .getByText("Встречи", { exact: true })
      .waitFor();
    assert.match(
      await item.locator(".savedHeading time").innerText(),
      /, \d{2}:\d{2}$/,
    );
    await capture("old-pin");
    await openList();
    await counts(93, 46, 1);
    await linked.api("collection", { room, seq: old.seq, collection: "Мысли" });
    await counts(93, 47, 0);
    await choose("Встречи");
    await page.getByText("Ничего не найдено", { exact: true }).waitFor();
    await openList();
    await choose("Мысли");
    await item.waitFor();
    await linked.api("delete", { room, seq: old.seq });
    await item.waitFor({ state: "detached" });
    await openList();
    await counts(92, 46, 0);
    await choose("Все записи");
    await button(page.locator(".dialog .chips"), "Все").click();
    await mark.waitFor({ state: "detached" });
    await main.getByText("Запись 92", { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), "Посмотреть расписание");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      key,
      "all saved counts, older pin, collection and search, linked move while open, deletion and retained draft",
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
