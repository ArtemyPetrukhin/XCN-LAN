import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, Client, clean, owner, url } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const id = mobile ? "phone" : "desktop",
    nick = "post_" + id;
  const a = await new Client().join("Вероника", nick);
  const b = await new Client().join("", nick, true, a);
  const title = "Экспедиция на берег озера " + id;
  const { id: room } = await owner.api("chat", { title, ids: [a.uid] });
  const api = (d) => b.api("schedule", { room, ...d });
  const list = async () => (await api({ mode: "list" })).items;
  const sent = async (text) =>
    (await owner.sync()).messages.filter((m) => m.text === text);
  const p = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    locale: "ru-RU",
    timezoneId: "Europe/Berlin",
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1160, height: 750 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  const panel = p.locator(".schedulePanel"),
    sheet = p.getByRole("dialog"),
    field = p.getByPlaceholder("Сообщение", { exact: true });
  const item = panel.locator(".planText"),
    text = panel.getByRole("textbox", {
      name: "Текст запланированного сообщения",
    });
  const date = panel.getByLabel("Дата отправки"),
    time = panel.getByLabel("Время отправки"),
    save = panel.locator(".planSave");
  const clock = button(p, "Запланированные"),
    click = (name) => button(panel, name).click();
  const snap = async (label) => {
    await p.waitForTimeout(230);
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + id + "-schedule-" + label + ".png",
      });
    if (label === "failure") return;
    assert.deepEqual(
      await p.evaluate(() =>
        [
          document.body,
          ...document.querySelectorAll(
            ".sheet,.schedulePanel,.schedulePanel header,.dateSlots,.dateSlots label,.planActions,.planOptions,.planList,.planConfirm,.planSave,.compose",
          ),
        ]
          .filter(
            (el) =>
              el.scrollWidth - el.clientWidth > 2 ||
              el.getBoundingClientRect().right > innerWidth + 1,
          )
          .map((e) => e.className || e.tagName),
      ),
      [],
      label + " overflow",
    );
  };
  const openRoom = async () =>
    p.locator("aside .chat").getByText(title, { exact: true }).click();
  const close = async () => {
    await p.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  };
  const menu = async () => {
    await button(p, "Добавить").click();
    await sheet.getByText("Отправить позже", { exact: true }).click();
    await text.waitFor();
  };
  const timedHold = async () => {
    const send = button(p, "Отправить");
    const evt = (kind) =>
      send.evaluate(
        (el, name) =>
          el.dispatchEvent(
            new Event(name, { bubbles: true, cancelable: true }),
          ),
        kind,
      );
    if (mobile) await evt("touchstart");
    else await send.click({ button: "right" });
    const plan = sheet.getByText("Отправить позже", { exact: true });
    await plan.waitFor();
    if (mobile) assert.equal(await evt("touchend"), false);
    await plan.click();
    await text.waitFor();
  };
  const confirm = async () => {
    await save.click();
    await panel.waitFor({ state: "hidden" });
    await clock.waitFor();
  };
  const cancel = async () => {
    await click("Отменить отправку");
    await click("Да, отменить");
    await item.waitFor({ state: "detached" });
    await close();
  };
  try {
    const source = "Встречаемся на пристани в девять",
      root = await owner.send(source, room);
    if (mobile) await b.api("prefs", { key: "theme", value: 0 });
    await p.goto(url);
    await openRoom();
    const first = "Возьмите с собой тёплые вещи";
    await field.fill(first);
    await menu();
    assert.equal(await text.inputValue(), first);
    await date.fill("2001-01-01");
    assert(await save.isDisabled());
    await date.fill("2099-12-31");
    assert(await save.isDisabled());
    const year = new Date().getFullYear() + 1;
    const sunday = 31 - new Date(Date.UTC(year, 2, 31)).getUTCDay();
    await date.fill(year + "-03-" + sunday);
    await time.fill("02:30");
    assert(await save.isDisabled());
    await panel.getByText("Проверьте дату и время", { exact: true }).waitFor();
    await click("1 час");
    assert(await save.isEnabled());
    await text.fill("  ");
    assert(await save.isDisabled());
    await text.fill(first);
    await click("Завтра, 09:00");
    assert.equal(await time.inputValue(), "09:00");
    await panel.getByRole("switch").click();
    await snap("create");
    const requests = [];
    const lost = async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "schedule" && data.mode === "create") {
        requests.push(data);
        if (requests.length <= 2) {
          assert((await route.fetch()).ok());
          return route.abort();
        }
      }
      return route.continue();
    };
    await p.route("**/api/v1", lost);
    await save.click();
    await click("Повторить");
    await panel.waitFor({ state: "hidden" });
    await p.unroute("**/api/v1", lost);
    assert.equal(requests.length, 3);
    assert.deepEqual(requests[0], requests[2]);
    assert.deepEqual(requests[0], requests[1]);
    await clock.waitFor();
    assert.equal(await field.inputValue(), "");
    let rows = await list();
    assert.equal(rows.length, 1);
    let [row] = rows;
    assert.equal(row.text, first);
    assert.equal(row.silent, true);
    assert.equal((await sent(first)).length, 0);
    assert.equal(
      (await owner.api("schedule", { mode: "list", room })).items.length,
      0,
    );
    await snap("clock");
    await clock.click();
    await item.waitFor();
    await snap("queue");
    await click("Изменить");
    await text.fill("Моя версия");
    const other = "Сбор на берегу в десять";
    await api({
      mode: "edit",
      cid: row.cid,
      version: row.version,
      text: other,
      sendAt: row.sendAt + 3600,
    });
    await panel.getByText(/изменено на другом устройстве/).waitFor();
    assert.equal(await text.inputValue(), "Моя версия");
    assert(await save.isDisabled());
    await snap("linked");
    await click("Загрузить новую версию");
    assert.equal(await text.inputValue(), other);
    const final = "В десять у синей лодки " + id;
    await text.fill(final);
    const changed = (await list())[0];
    await api({
      mode: "edit",
      cid: changed.cid,
      version: changed.version,
      text: "Выезд позже",
      sendAt: changed.sendAt + 3600,
      silent: true,
    });
    await panel.getByText("Выезд позже", { exact: true }).waitFor();
    await click("Перенести мой текст");
    assert.equal(await text.inputValue(), final);
    assert.equal(await time.inputValue(), "11:00");
    assert.equal(
      await panel.getByRole("switch").getAttribute("aria-checked"),
      "true",
    );
    assert.equal((await list())[0].text, "Выезд позже");
    await click("15 мин");
    await save.click();
    await panel.getByText(final, { exact: true }).waitFor();
    assert.equal((await list())[0].text, final);
    await click("Отправить сейчас");
    await click("Назад");
    assert.equal((await sent(final)).length, 0);
    await click("Отправить сейчас");
    await click("Да, отправить");
    await item.waitFor({ state: "hidden" });
    await close();
    await p.locator("article").getByText(final, { exact: true }).waitFor();
    assert.equal((await sent(final)).length, 1);
    assert.equal((await list()).length, 0);
    console.log(
      "PASS",
      id,
      "time choices, bounds, short window, dropped receipt, private queue, linked collision and send now",
    );
    await field.fill("Проверка удержания");
    await timedHold();
    await confirm();
    assert.equal((await sent("Проверка удержания")).length, 0);
    await clock.click();
    await item.waitFor();
    await cancel();
    await clock.waitFor({ state: "hidden" });
    assert.equal((await list()).length, 0);
    const keep = "Свежий текст после закрытия";
    await field.fill("Дождаться подтверждения");
    let release, started;
    const gate = new Promise((resolve) => (release = resolve)),
      captured = new Promise((resolve) => (started = resolve));
    const slow = async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "schedule" && data.mode === "create") {
        const response = await route.fetch();
        started();
        await gate;
        return route.fulfill({ response });
      }
      return route.continue();
    };
    await p.route("**/api/v1", slow);
    await menu();
    if (mobile) {
      await p.setViewportSize({ width: 568, height: 320 });
      await snap("short");
    }
    await save.click();
    try {
      await Promise.race([
        captured,
        p.waitForTimeout(5000).then(() => {
          throw Error("No schedule request");
        }),
      ]);
      await close();
      if (mobile) await p.setViewportSize({ width: 320, height: 568 });
      await field.fill(keep);
    } finally {
      release();
    }
    await p.locator(".tip").filter({ hasText: "Запланировано" }).waitFor();
    await p.unroute("**/api/v1", slow);
    await clock.click();
    await item.waitFor();
    assert.equal((await list()).length, 1);
    await cancel();
    assert.equal(await field.inputValue(), keep);
    console.log(
      "PASS",
      id,
      "dismissal during submission keeps newer draft and receipt",
    );
    await field.fill("Не пропасть при закрытии");
    await field.press("Control+Alt+Enter");
    await text.waitFor();
    await close();
    assert.equal(await field.inputValue(), "Не пропасть при закрытии");
    const base = p
      .locator("article .body")
      .getByText(source, { exact: true })
      .or(p.locator("article").getByText(source, { exact: true }))
      .first();
    const word = "пристани";
    await base.evaluate((el, w) => {
      const offset = el.textContent.indexOf(w),
        r = document.createRange();
      r.setStart(el.firstChild, offset);
      r.setEnd(el.firstChild, offset + w.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }, word);
    await p.locator(".quoteShortcut").click();
    await p.locator(".replyPreview").waitFor();
    await field.press("Control+Alt+Enter");
    await panel.locator(".planQuote").waitFor();
    await confirm();
    const [q] = await list();
    assert.equal(q.quote, word);
    assert.equal(q.reply, root.seq);
    await owner.api("delete", { room, seq: root.seq });
    await clock.click();
    await panel.getByText("На паузе", { exact: true }).waitFor();
    await snap("paused");
    await click("Изменить");
    assert(await save.isDisabled());
    await panel.getByRole("checkbox").check();
    await save.click();
    await item.waitFor();
    assert.equal((await list())[0].reply, undefined);
    await cancel();
    console.log(
      "PASS",
      id,
      "send hold, cancel, keyboard, unsent draft, selected word, deleted source and detach",
    );
    await field.fill("Отдельный черновик");
    await p
      .locator("article")
      .filter({ hasText: final })
      .locator(".bubble")
      .click({ button: "right" });
    await sheet.getByText("Открыть ветку", { exact: true }).click();
    const comment = p.getByPlaceholder("Комментарий", { exact: true });
    await comment.fill("Приду с термосом");
    await menu();
    await confirm();
    const [thread] = await list();
    assert.equal(thread.thread, (await sent(final))[0].seq);
    assert.equal(await comment.inputValue(), "");
    await clock.click();
    await click("Отправить сейчас");
    await click("Да, отправить");
    await item.waitFor({ state: "hidden" });
    await close();
    await p
      .locator("article")
      .getByText("Приду с термосом", { exact: true })
      .waitFor();
    await p.keyboard.press("Escape");
    await field.waitFor();
    assert.equal(await field.inputValue(), "Отдельный черновик");
    const silent = "Без звука через клавиатуру " + id;
    await field.fill(silent);
    await field.press("Control+Shift+Enter");
    await p.locator("article").getByText(silent, { exact: true }).waitFor();
    assert((await sent(silent))[0].silent);
    assert.equal((await list()).length, 0);
    const old = async (route) => {
      if (route.request().postDataJSON().op === "sync") {
        const response = await route.fetch(),
          json = await response.json();
        delete json.scheduleAPI;
        delete json.serverNow;
        return route.fulfill({ response, json });
      }
      return route.continue();
    };
    await p.route("**/api/v1", old);
    await p.reload();
    await openRoom();
    await field.fill("Не отправлять при нажатии сочетания");
    await field.press("Control+Alt+Enter");
    assert.equal(
      await field.inputValue(),
      "Не отправлять при нажатии сочетания",
    );
    await button(p, "Добавить").click();
    await sheet.getByText("Оформление чата", { exact: true }).waitFor();
    assert.equal(
      await sheet.getByText("Отправить позже", { exact: true }).count(),
      0,
    );
    await close();
    assert.equal((await sent("Не отправлять при нажатии сочетания")).length, 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "thread delivery, isolated main draft and legacy server",
    );
  } catch (e) {
    await snap("failure");
    console.error(errors);
    throw e;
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
