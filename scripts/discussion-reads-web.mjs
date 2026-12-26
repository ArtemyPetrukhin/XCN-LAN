import { start, owner, Client, clean, url } from "./fixture.mjs";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const profile = mobile ? "mobile" : "desktop";
  const nick = "liza_" + profile;
  const a = await new Client().join("Лиза", nick);
  const mirror = await new Client().join("", nick, true, a);
  const { id: room } = await owner.api("chat", {
    title: "Фестивали",
    ids: [a.uid],
  });
  const { seq: root } = await owner.send("Слушаем музыку", room);
  const { seq: next } = await owner.send("Смотрим кино", room);
  const { seq: first } = await owner.send("Есть два билета", room, {
    thread: root,
  });
  const { seq: mentioned } = await owner.send(
    "@" + nick + ", встречаемся у кинотеатра",
    room,
    { thread: next },
  );
  for (let i = 1; i <= 111; i++)
    await owner.send("Время сеанса · " + i, room, { thread: next });
  for (let i = 1; i <= 128; i++)
    await owner.send("День фестиваля № " + i, room);
  const last = await owner.send("Увидимся завтра", room);
  const status = async (client = mirror) =>
    (await client.sync()).rooms.find((x) => x.id === room);
  const until = async (msg) => {
    let current;
    for (let tries = 0; tries < 60; tries++) {
      current = await status();
      if (msg(current)) return current;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw Error(
      "Read state did not converge " +
        JSON.stringify({
          seen: current.seen,
          unread: current.unread,
          discussions: current.discussions,
        }),
    );
  };
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1170, height: 740 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  const shot = async (suffix) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + profile + "-pending-" + suffix + ".png",
        animations: "disabled",
      });
  };
  const trigger = button(page, "Новые комментарии");
  const tag = button(page, "Упоминания в ветках");
  const box = page.locator(".messages");
  const field = page.locator(".compose textarea");
  const current = async (seq) => {
    await box.locator("#m" + seq + '[aria-current="true"]').waitFor();
    await page.waitForFunction((s) => {
      const row = document.getElementById("m" + s)?.getBoundingClientRect(),
        view = document.querySelector(".messages")?.getBoundingClientRect();
      return row && view && row.top < view.bottom && row.bottom > view.top;
    }, seq);
  };
  try {
    await page.goto(url);
    await page
      .locator("aside .chat")
      .getByText("Фестивали", { exact: true })
      .click();
    await trigger.waitFor();
    await tag.waitFor();
    await field.fill("Дописать позже");
    const main = button(page, "Отметить ленту прочитанной");
    await main.waitFor();
    assert.equal((await status()).unreadMain, 131);
    await main.click();
    const s = await until((r) => r.seen === last.seq);
    assert.equal(s.unread, 113);
    assert.equal(s.mentions, 1);
    assert.equal(await box.locator("#m" + root).count(), 0);
    assert.equal(await box.locator("#m" + next).count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    await shot("summary");
    let attempts = 0;
    const receipt = async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "ack" && data.seq === mentioned && data.read) {
        if (++attempts === 1) return route.abort();
      }
      return route.continue();
    };
    await page.route("**/api/v1", receipt);
    await page.evaluate(() => {
      Object.defineProperty(document, "hasFocus", {
        configurable: true,
        value: () => false,
      });
    });
    await tag.click();
    await current(mentioned);
    await shot("mention");
    assert.equal((await status()).mentions, 1);
    assert.equal(attempts, 0, "background tab acknowledged the comment");
    await page.evaluate(() => {
      delete document.hasFocus;
      window.dispatchEvent(new Event("focus"));
    });
    const marked = await until((r) => r.discussions[next]?.seen === mentioned);
    await page.unroute("**/api/v1", receipt);
    assert.equal(attempts, 2, "interrupted read receipt was not retried once");
    assert.equal(marked.unread, 112);
    assert.equal(marked.mentions, 0);
    assert.equal(marked.discussions[root].first, first);
    assert.equal(marked.seen, last.seq);
    assert.equal((await status(owner)).discussions[next].others, mentioned);
    await button(page.locator(".jumpHeader"), "К чату").click();
    await trigger.waitFor();
    assert.equal(await field.inputValue(), "Дописать позже");
    // The mirror observes the server before this page's sync can land.
    // Wait for the new local totals before using them for navigation.
    await trigger.getByText("112", { exact: true }).waitFor({ state: "attached", timeout: 2500 });
    assert.equal(await tag.count(), 0);
    await trigger.click();
    await current(first);
    await until((r) => r.unread === 111);
    await page.goBack();
    await trigger.waitFor();
    await trigger.getByText("111", { exact: true }).waitFor({ state: "attached", timeout: 2500 });
    const follow = (await status()).discussions[next].first;
    await trigger.click();
    await current(follow);
    // A second device can see the saved receipt while this tab still
    // has a previous snapshot. Hold sync across the back navigation to
    // verify that the returned inbox converges without a manual reload.
    let resume;
    const paused = new Promise((resolve) => { resume = resolve; });
    let held = 0;
    const deferSync = async (route) => {
      if (route.request().postDataJSON().op === "sync") {
        held++;
        await paused;
      }
      return route.continue();
    };
    await page.route("**/api/v1", deferSync);
    try {
      await button(page.locator(".jumpHeader"), "К новым сообщениям").click();
      await until((r) => r.unread === 0);
      await until(() => held > 0);
      await button(page, "Назад к чату").click();
      await field.waitFor();
      assert.equal(await field.inputValue(), "Дописать позже");
    } finally {
      resume();
    }
    await trigger.waitFor({ state: "detached", timeout: 2500 });
    await page.unroute("**/api/v1", deferSync);
    assert.equal(await trigger.count(), 0);
    assert.equal(await field.inputValue(), "Дописать позже");
    console.log(
      "PASS",
      profile,
      "unloaded roots, first of 112 comments, background focus, lost receipt, next thread, back and draft",
    );

    const incoming = await owner.send("@" + nick + ", есть вопрос", room, {
      thread: root,
    });
    await tag.waitFor();
    const after = await owner.send("Уточним позже", room);
    await until(
      (r) => r.seen === after.seq && r.unread === 1 && r.mentions === 1,
    );
    await page.reload();
    const chat = page.locator("aside .chat").filter({ hasText: "Фестивали" });
    await chat.locator(".mentionBadge").waitFor();
    await chat.click();
    await tag.waitFor();
    await mirror.api("ack", { room, seq: incoming.seq, read: true });
    await trigger.waitFor({ state: "detached" });
    await until((r) => r.unread === 0);
    const kept = await owner.send("Обсудим за кофе", room, { thread: root });
    await trigger.waitFor();
    await owner.api("delete", { room, seq: root });
    await trigger.click();
    await current(kept.seq);
    await page.locator(".threadView .deletedThread").waitFor();
    assert.equal(await field.count(), 0);
    await owner.api("member", { room, id: a.uid, role: "remove" });
    await page.locator(".dialog").waitFor({ state: "detached" });
    assert.equal(await trigger.count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      profile,
      "later root cannot clear a tag, linked-device receipt, deleted root, loss of access",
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
