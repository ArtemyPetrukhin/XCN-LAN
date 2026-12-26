import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium, webkit } from "playwright";
import { Client, clean, start, dir, url, owner } from "./fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const sql = (statement) =>
  execFileSync("sqlite3", [dir + "/space.db", ".timeout 5000", statement]);
async function check(browser, phone) {
  const id = phone ? "phone" : "desktop",
    title = phone ? "Картинки с выставки" : "Маяк на мысу";
  const a = await new Client().join("Лиза Орлова", "liza" + id);
  if (!phone) await a.api("prefs", { key: "theme", value: 0 });
  const { id: room } = await owner.api("chat", { ids: [a.uid], title });
  const send = async (text, time, extra = {}, user = owner) => {
    const { seq } = await user.send(text, room, extra);
    sql(
      "update messages set body=json_set(body,'$.time','" +
        time +
        "') where seq=" +
        seq,
    );
    return seq;
  };
  const before = await send("Набросок плана", "2026-03-28T22:59:59.999999999Z");
  const first = await send("План на воскресенье", "2026-03-28T23:00:00Z");
  const comment = await send(
    "План для ветки",
    "2026-03-29T00:30:00Z",
    { thread: first },
    a,
  );
  const last = await send("План на вечер", "2026-03-29T21:59:59.999999999Z");
  const after = await send("План на понедельник", "2026-03-29T22:00:00Z");
  const page = await browser.newPage({
    viewport: phone
      ? { width: 320, height: 568 }
      : { width: 1140, height: 720 },
    timezoneId: "Europe/Berlin",
    isMobile: phone,
    hasTouch: phone,
  });
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  const issues = [];
  page.on("pageerror", (e) => issues.push(e.message));
  page.setDefaultTimeout(5600);
  const shot = async (name) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-day-" + name + ".png",
        animations: "disabled",
      });
  };
  const n = page.locator(".daySearch"),
    nav = page.locator(".conversationFind"),
    box = page.locator(".messages"),
    draft = page.locator(".compose textarea");
  const row = (seq) => box.locator("#m" + seq);
  const cell = (x) => n.locator('[data-day="' + x + '"]');
  const hit = (seq) => box.locator("#m" + seq + '[aria-current="true"]');
  const find = nav.getByRole("searchbox");
  const select = (text) =>
    n.locator(".dayResult").getByText(text, { exact: true }).waitFor();
  const requests = [];
  let failure = false,
    hold = false,
    release,
    waiter;
  const gate = new Promise((resolve) => {
    waiter = resolve;
  });
  let legacy = false;
  await page.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (legacy && data?.op === "sync") {
      const response = await route.fetch();
      const json = await response.json();
      delete json.calendarAPI;
      return route.fulfill({ response, json });
    }
    if (
      data?.op === "send" &&
      data.room === a.uid &&
      data.text === "Заметка в очереди"
    ) {
      return route.fulfill({
        status: 500,
        json: { error: "Не удалось сохранить" },
      });
    }
    if (data?.op !== "calendar") return route.continue();
    requests.push(data);
    if (failure) {
      failure = false;
      return route.abort();
    }
    if (hold) {
      hold = false;
      const response = await route.fetch();
      await new Promise((done) => {
        release = done;
        waiter();
      });
      return route.fulfill({ response }).catch(() => {});
    }
    return route.continue();
  });
  const fits = async () => {
    const bounds = await page.evaluate(() =>
      [
        document.body,
        ...document.querySelectorAll(
          ".sheet,.dayCells,.dialog,.findEntry,.findTools",
        ),
      ].map((e) => [e.className, e.clientWidth, e.scrollWidth]),
    );
    for (const [_, w, scroll] of bounds)
      assert(scroll <= w + 1, JSON.stringify(bounds));
  };
  try {
    await page.clock.setFixedTime(new Date("2026-03-30T11:40:00Z"));
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await row(after).waitFor();
    const clear = button(page, "Отметить ленту прочитанной");
    if (await clear.isVisible()) await clear.click();
    const text = "Нужна карта тропы";
    await draft.fill(text);
    assert.equal(requests.length, 0);
    await button(box, "Перейти к дате · Вчера").click();
    await select("3 сообщения");
    assert.equal(await cell(20260329).getAttribute("aria-pressed"), "true");
    assert.equal(requests.at(-1).dateRange.length, 43);
    const edges = requests.at(-1).dateRange;
    assert(edges.some((t, i) => i && t - edges[i - 1] === 23 * 3600));
    await fits();
    await shot("month");
    const was = page.viewportSize();
    await page.setViewportSize({ width: 568, height: 320 });
    await fits();
    await shot("short");
    assert(
      await page
        .locator(".sheet")
        .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    );
    await page.setViewportSize(was);
    await fits();
    await cell(20260329).press("ArrowLeft");
    await select("1 сообщение");
    assert.equal(await cell(20260328).getAttribute("aria-pressed"), "true");
    await cell(20260328).press("ArrowRight");
    await button(n, "Показать за день").click();
    await hit(last).waitFor();
    assert.equal(await row(before).count(), 0);
    assert.equal(await row(after).count(), 0);
    assert.equal(await box.locator("article").count(), 2);
    assert.equal(await box.locator(".threadSearchLink").count(), 1);
    await fits();
    await shot("results");
    assert.equal(await box.locator(".date").count(), 0);
    await find.fill("план");
    await hit(last).waitFor();
    await nav.getByLabel("Автор сообщения").selectOption(owner.uid);
    await hit(last).waitFor();
    await nav.locator(".dayOpen").click();
    await select("2 сообщения");
    assert.equal(requests.at(-1).query, "план");
    assert.equal(requests.at(-1).author, owner.uid);
    await button(n, "К первому").click();
    await hit(first).waitFor();
    await row(before).waitFor();
    await row(after).waitFor();
    await button(page.locator(".jumpHeader"), "К результатам").click();
    await hit(last).waitFor();
    assert.equal(await find.inputValue(), "план");
    await nav.getByLabel("Автор сообщения").selectOption(a.uid);
    await box.locator(".threadSearchLink").waitFor();
    await nav.locator(".dayOpen").click();
    await select("1 сообщение");
    await button(n, "К первому").click();
    await hit(comment).waitFor();
    await button(page.locator(".jumpHeader"), "К результатам").click();
    await box.locator(".threadSearchLink").waitFor();
    assert.equal(await nav.getByLabel("Автор сообщения").inputValue(), a.uid);
    assert.match(await nav.locator(".dayOpen").innerText(), /29.03.26/);
    await button(nav, "Закрыть поиск").click();
    await row(after).waitFor();
    assert.equal(await draft.inputValue(), text);
    console.log(
      "PASS",
      id,
      "local midnight, date divider, keyboard day, filtered counts, first message, thread return, stored date and draft",
    );
    await button(page, "Найти в переписке").click();
    failure = true;
    await button(nav, "Поиск по дате").click();
    await button(n, "Повторить").click();
    await select("1 сообщение");
    hold = true;
    await button(n, "Предыдущий месяц").click();
    let timeout;
    try {
      await Promise.race([
        gate,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error("No month loaded")), 5400);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    await button(n, "Сегодня").click();
    await select("1 сообщение");
    release();
    await page.waitForTimeout(145);
    assert.equal(await cell(20260330).getAttribute("aria-pressed"), "true");
    await select("1 сообщение");
    await n.getByLabel("Год", { exact: true }).selectOption({ label: "2025" });
    await select("Совпадений нет");
    assert(await button(n, "Показать за день").isDisabled());
    await button(n, "Сегодня").click();
    await select("1 сообщение");
    await button(n, "Показать за день").click();
    await hit(after).waitFor();
    await nav.locator(".dayOpen").click();
    await select("1 сообщение");
    await button(n, "Снять фильтр по дате").click();
    await row(before).waitFor();
    assert.equal(await nav.locator(".dayOpen.active").count(), 0);
    await button(nav, "Поиск по дате").click();
    await select("1 сообщение");
    await owner.api("delete", { room, seq: after });
    await select("Совпадений нет");
    await cell(20260329).click();
    await select("3 сообщения");
    await owner.api("member", { room, id: a.uid, role: "remove" });
    await n.waitFor({ state: "detached" });
    await page
      .locator("aside .chat")
      .getByText(title, { exact: true })
      .waitFor({ state: "detached" });
    await owner.api("member", { room, id: a.uid, role: "member" });
    const memo = await a.send("Заметка с выставки", a.uid);
    sql(
      "update messages set body=json_set(body,'$.time','2026-03-30T06:00:00Z') where seq=" +
        memo.seq,
    );
    await page.reload();
    await page.locator("nav").getByText("Избранное").click();
    await row(memo.seq).waitFor();
    await draft.fill("Заметка в очереди");
    await button(page, "Отправить").click();
    const pending = page
      .locator(".pending")
      .filter({ hasText: "Заметка в очереди" });
    await pending.getByText("Не удалось сохранить").waitFor();
    await button(page, "Найти в переписке").click();
    await button(nav, "Поиск по дате").click();
    await select("1 сообщение");
    await button(n, "Показать за день").click();
    await hit(memo.seq).waitFor();
    assert.equal(await pending.count(), 0);
    await nav.locator(".dayOpen").click();
    await button(n, "Снять фильтр по дате").click();
    await pending.waitFor();
    console.log(
      "PASS",
      id,
      "saved queue excluded from date results, pending note restored after clearing",
    );
    legacy = true;
    await page.reload();
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await row(last).waitFor();
    await button(page, "Найти в переписке").click();
    await find.waitFor();
    assert.equal(await nav.locator(".dayOpen").count(), 0);
    assert.equal(await box.locator("button.date").count(), 0);
    assert.deepEqual(issues, []);
    console.log(
      "PASS",
      id,
      "network retry, stale month, year, reset, live deletion, membership removal and old server",
    );
  } catch (err) {
    await shot("failure");
    console.log(issues);
    throw err;
  } finally {
    release?.();
    await page.close();
  }
}
let browser;
try {
  await start();
  await owner.sync();
  for (const phone of [false, true]) {
    browser = phone
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    await check(browser, phone);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
