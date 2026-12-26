import { start, owner, Client, clean, url } from "./fixture.mjs";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const button = (root, name) => root.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const platform = mobile ? "mobile" : "desktop",
    nick = "river_" + platform;
  const me = await new Client().join("Настя", nick);
  const linked = await new Client().join("", nick, true, me);
  const { id: room } = await owner.api("chat", {
    title: "Сплав",
    ids: [me.uid],
  });
  const send = (text) => owner.send(text, room);
  const head = (await send("Запись открыта")).seq;
  const next = (await send("Есть ещё две лодки")).seq;
  const mention = (await send("@" + nick + ", кому нужен жилет?")).seq;
  const after = (await send("Берём карты")).seq;
  const comment = await owner.send("@" + nick + " посмотри в чате", room, {
    thread: head,
  });
  for (let i = 1; i <= 161; i++) await send("Стоянка № " + i);
  const last = (await send("Лодки готовы")).seq;
  const get = async () =>
    (await linked.sync()).rooms.find((r) => r.id === room);
  async function wait(name, ok) {
    let info;
    for (let i = 0; i < 72; i++) {
      info = await get();
      if (ok(info)) return info;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw Error(
      name +
        " seen=" +
        info?.seen +
        " first=" +
        info?.firstUnread +
        " count=" +
        info?.unreadMain,
    );
  }
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1170, height: 744 },
    hasTouch: mobile,
    isMobile: mobile,
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = me.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  const shot = async (s) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + platform + "-first-" + s + ".png",
        animations: "disabled",
      });
  };
  const first = button(page, "К первому непрочитанному сообщению");
  const at = button(page, "Упоминания в чате");
  const done = button(page, "Отметить ленту прочитанной");
  const thread = button(page, "Упоминания в ветках");
  const input = page.locator(".compose textarea");
  const box = page.locator(".messages");
  const jump = page.locator(".jumpHeader");
  const target = async (seq) => {
    await box.locator("#m" + seq + '[aria-current="true"]').waitFor();
    await page.waitForFunction((seq) => {
      const row = document.getElementById("m" + seq)?.getBoundingClientRect();
      const area = document.querySelector(".messages")?.getBoundingClientRect();
      return row && area && row.top < area.bottom && row.bottom > area.top;
    }, seq);
  };
  const chat = page.locator("aside .chat").getByText("Сплав", { exact: true });
  try {
    await page.goto(url);
    await chat.click();
    await first.waitFor();
    await input.fill("Проверить список");
    await page.waitForTimeout(250);
    const initial = await get();
    assert.equal(initial.seen, 0);
    assert.equal(initial.unreadMain, 166);
    assert.equal(initial.mentions, 2);
    assert.equal(initial.firstMention, mention);
    assert.equal(initial.firstUnread, head);
    assert.equal(initial.lastUnread, last);
    assert.equal(await box.locator("#m" + head).count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    assert.equal(
      await page.evaluate(
        () =>
          document.querySelector(".mainInbox").scrollWidth <=
          document.querySelector(".mainInbox").clientWidth,
      ),
      true,
    );
    await shot("summary");
    if (mobile) {
      const size = page.viewportSize();
      await input.fill("Список\nПалатка\nСпички\nЧай\nКарта\nКомпас");
      await input.focus();
      await input.evaluate((e) => {
        e.setSelectionRange(e.value.length, e.value.length);
        e.scrollTop = e.scrollHeight;
      });
      await page.setViewportSize({ width: 320, height: 296 });
      await page.waitForTimeout(340);
      await shot("keyboard");
      const fit = await page.evaluate(() => {
        const list = document
          .querySelector(".messages")
          .getBoundingClientRect();
        const input = document
          .querySelector(".compose textarea")
          .getBoundingClientRect();
        const field = document.querySelector(".compose textarea");
        const alerts = document.querySelectorAll(".threadInbox");
        return {
          transcript: list.height,
          bottom: input.bottom,
          width: document.documentElement.scrollWidth,
          clipped: [...alerts].some((a) => a.scrollWidth > a.clientWidth),
          cursorAtEnd: field.selectionStart === field.value.length,
          hiddenTail: field.scrollHeight - field.scrollTop - field.clientHeight,
        };
      });
      assert(
        fit.transcript >= 68 &&
          fit.bottom <= 296 &&
          fit.width <= 320 &&
          !fit.clipped,
        JSON.stringify(fit),
      );
      assert(fit.cursorAtEnd && fit.hiddenTail <= 2, JSON.stringify(fit));
      await input.evaluate((e) => {
        e.setSelectionRange(0, 6);
        e.scrollTop = 0;
      });
      await page.setViewportSize(size);
      await page.waitForTimeout(180);
      assert.deepEqual(
        await input.evaluate((e) => [
          e.selectionStart,
          e.selectionEnd,
          e.scrollTop,
        ]),
        [0, 6, 0],
      );
      await input.fill("Проверить список");
      await page.waitForTimeout(160);
    }
    await first.click();
    await target(head);
    let state = await wait("first", (r) => r.seen === head);
    assert.equal(state.firstUnread, next);
    assert.equal(state.unreadMain, 165);
    assert.equal(state.mentions, 2);
    await shot("target");
    await button(jump, "К чату").click();
    await first.waitFor();
    assert.equal(await input.inputValue(), "Проверить список");
    await at.click();
    await target(mention);
    state = await wait("mention", (r) => r.seen === mention);
    assert.equal(state.firstUnread, after);
    assert.equal(state.mentionsMain, 0);
    assert.equal(state.mentions, 1);
    assert.equal(state.discussions[head].first, comment.seq);
    await page.goBack();
    await first.waitFor();
    assert.equal(await at.count(), 0);
    await thread.waitFor();
    assert.equal(await input.inputValue(), "Проверить список");
    console.log(
      "PASS",
      platform,
      "166 unseen rows, old mention and independent discussion, first target, browser back and draft",
    );

    await linked.api("ack", { room, seq: after, read: true });
    await page
      .locator(".mainInbox .inboxCount")
      .getByText("162", { exact: true })
      .waitFor();
    let drop = true;
    const fault = async (route) => {
      const data = route.request().postDataJSON();
      if (drop && data.op === "ack" && data.seq === last && data.read) {
        drop = false;
        return route.abort();
      }
      return route.continue();
    };
    await page.route("**/api/v1", fault);
    await done.click();
    await page
      .getByText("Не удалось отметить прочитанным. Повторите попытку", {
        exact: true,
      })
      .waitFor();
    assert.equal((await get()).seen, after);
    await page.unroute("**/api/v1", fault);
    await done.click();
    await first.waitFor({ state: "detached" });
    state = await wait("read main", (r) => r.seen === last);
    assert.equal(state.unread, 1);
    await thread.waitFor();
    await linked.api("ack", { room, seq: comment.seq, read: true });
    await thread.waitFor({ state: "detached" });
    await page.goto(url);
    await chat.waitFor();
    const start = (await send("Маршрут на пятницу")).seq;
    for (let i = 1; i < 41; i++) await send("Этап № " + i);
    const final = (await send("До встречи!")).seq;
    await chat.click();
    await first.waitFor();
    assert.equal((await get()).firstUnread, start);
    await box
      .locator("#m" + start)
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    const partial = await wait(
      "partial scroll",
      (r) => r.seen >= start && r.seen < final,
    );
    assert(partial.unreadMain > 0 && partial.unreadMain < 42);
    await page.waitForTimeout(350);
    assert(
      (await get()).seen < final,
      "manual scroll consumed messages below the viewport",
    );
    const readNext = (await get()).firstUnread;
    await first.click();
    await target(readNext);
    await button(jump, "К новым сообщениям").click();
    await wait("explicit latest", (r) => r.seen === final && !r.unread);
    await first.waitFor({ state: "detached" });
    const live = await send("Чай уже заварили");
    await wait("live", (r) => r.seen === live.seq);
    assert.equal(await first.count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      platform,
      "linked progress, interrupted explicit read, retry, visible range on scroll, latest and live receipt",
    );
  } catch (e) {
    await shot("failed");
    console.error(errors);
    throw e;
  } finally {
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
    await run(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
