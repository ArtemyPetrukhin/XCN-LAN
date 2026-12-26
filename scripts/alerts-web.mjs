import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, owner, url, Client } from "./fixture.mjs";

const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const label = mobile ? "mobile" : "desktop";
  const title = "Киноклуб · " + label;
  const nick = "max_" + label;
  const a = await new Client().join("Максим", nick);
  const mirror = await new Client().join("", nick, true, a);
  const room = (await owner.api("chat", { title, ids: [a.uid] })).id;
  const first = (await owner.send("Выбираем фильм", room)).seq;
  const mine = (await a.send("У меня дома есть проектор", room)).seq;
  const other = (
    await owner.api("chat", { title: "Билеты · " + label, ids: [a.uid] })
  ).id;
  const root = (await owner.send("Где купить?", other)).seq;
  const status = async () =>
    (await mirror.sync()).rooms.find((r) => r.id === room);
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1190, height: 732 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const err = [];
  page.on("pageerror", (e) => err.push(e.message));
  page.setDefaultTimeout(6500);
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  const chat = (name) =>
    page.locator("aside .chat").getByText(name, { exact: true });
  const input = page.locator(".compose textarea");
  const banner = page.locator(".messageAlert");
  const current = (seq) =>
    page.locator("#m" + seq + '[aria-current="true"]').waitFor();
  const showMenu = async () => {
    await button(page, "О чате").click();
    await button(page, "Уведомления").click();
  };
  const shot = async (name) => {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + label + "-alerts-" + name + ".png",
        animations: "disabled",
      });
  };
  const until = async (fn) => {
    for (let i = 0; i < 70; i++) {
      if (await fn()) return;
      await page.waitForTimeout(55);
    }
    assert.fail("linked alert state did not update");
  };
  const absent = async () => {
    await page.waitForTimeout(350);
    assert.equal(await banner.count(), 0);
  };
  const goRoom = async (name) => {
    if (mobile && (await button(page, "Назад").isVisible()))
      await button(page, "Назад").click();
    await chat(name).click();
    await input.waitFor();
  };
  try {
    await page.goto(url);
    await goRoom(title);
    await input.fill("Забрать проектор");
    await showMenu();
    await shot("settings");
    await button(page, "Важные").click();
    await until(async () => (await status()).alerts === "important");
    await page.keyboard.press("Escape");
    await goRoom("Билеты · " + label);
    await input.fill("Спросить про цены");
    await owner.send("Скоро приду", room);
    await owner.send("@" + nick + ", секретный тихий текст", room, {
      silent: true,
    });
    await absent();
    let unlock,
      held = false;
    const gate = new Promise((resolve) => (unlock = resolve));
    const pause = async (route) => {
      if (!held && route.request().postDataJSON().op === "sync") {
        held = true;
        await gate;
      }
      return route.continue();
    };
    await page.route("**/api/v1", pause);
    const tag = await owner.send("@" + nick + ", возьмёшь плед?", room);
    await until(() => held);
    await owner.send("Ещё принесу чай", room);
    unlock();
    await banner.getByText("Вас упомянули", { exact: true }).waitFor();
    await page.unroute("**/api/v1", pause);
    assert(!(await banner.innerText()).includes("плед"));
    assert.equal(await input.inputValue(), "Спросить про цены");
    await shot("incoming");
    await banner.getByText("Вас упомянули", { exact: true }).click();
    await current(tag.seq);
    await button(page, "К чату").click();
    await banner.waitFor({ state: "detached" });
    assert.equal(await input.inputValue(), "Забрать проектор");
    const note = await owner.send("@" + nick + ", другой сеанс", room, {
      thread: first,
    });
    await banner.getByText("Вас упомянули в ветке", { exact: true }).waitFor();
    await banner.getByText("Вас упомянули в ветке", { exact: true }).click();
    await current(note.seq);
    await shot("discussion");
    await button(page, "К чату").click();
    await input.waitFor();
    assert.equal(await input.inputValue(), "Забрать проектор");
    await owner.send("Обычный комментарий", room, { thread: first });
    await absent();
    await owner.send("Какая модель?", room, { thread: mine });
    await banner.getByText("Новый комментарий", { exact: true }).waitFor();
    await button(page, "Закрыть уведомление").click();
    await absent();
    await goRoom("Билеты · " + label);
    await owner.send("Отличная идея", room, { reply: mine });
    await banner.getByText("Вам ответили", { exact: true }).waitFor();
    await mirror.api("alerts", { room, mode: "off" });
    await banner.waitFor({ state: "detached" });
    await owner.send("@" + nick + " без уведомлений", room);
    await absent();
    assert((await status()).mentions > 0);
    console.log(
      "PASS",
      label,
      "only important alerts, batch priority, silent posts, threads, personal replies, close and sync",
    );
    await mirror.api("alerts", { room, mode: "all" });
    const important = await owner.send("@" + nick + ", а ключи?", room);
    await banner.getByText("Вас упомянули", { exact: true }).waitFor();
    await owner.send("Возьму стулья", room);
    await page.waitForTimeout(280);
    assert(
      await banner.getByText("Вас упомянули", { exact: true }).isVisible(),
    );
    await mirror.api("ack", { room, seq: important.seq, read: true });
    await banner.waitFor({ state: "detached" });
    const removed = await owner.send("@" + nick + ", отмена", room);
    await banner.getByText("Вас упомянули", { exact: true }).waitFor();
    await owner.api("delete", { room, seq: removed.seq });
    await banner.waitFor({ state: "detached" });
    const comment = await owner.send("@" + nick + ", в другой ветке", room, {
      thread: first,
    });
    await banner.getByText("Вас упомянули в ветке", { exact: true }).waitFor();
    const main = await owner.send("Обычное сообщение", room);
    await mirror.api("ack", { room, seq: main.seq, read: true });
    await page.waitForTimeout(210);
    assert(
      await banner
        .getByText("Вас упомянули в ветке", { exact: true })
        .isVisible(),
    );
    await mirror.api("ack", { room, seq: comment.seq, read: true });
    await banner.waitFor({ state: "detached" });
    console.log(
      "PASS",
      label,
      "tag over later regular post, deletion, linked main and discussion reads",
    );
    await owner.send("Только что подошёл", room);
    await banner.getByText("Новое сообщение", { exact: true }).waitFor();
    await owner.api("member", { room, id: a.uid, role: "remove" });
    await banner.waitFor({ state: "detached" });
    await owner.send("Уже без нас", room);
    await absent();
    const visible = await owner.send("@" + nick + " а здесь?", other);
    await page.locator("#m" + visible.seq).waitFor();
    await absent();
    await owner.send("@" + nick + " здесь", other, { thread: root });
    await banner.waitFor();
    await mirror.api("prefs", { key: "notify", value: false });
    await banner.waitFor({ state: "detached" });
    await owner.send("@" + nick + " много сообщений", other, { thread: root });
    await absent();
    // Delay a sync while a discussion the user isn't viewing
    // accumulates more comments than a single history page can hold.
    await mirror.api("prefs", { key: "notify", value: true });
    await input.fill("Останется здесь");
    let release,
      blocked = false;
    const barrier = new Promise((resolve) => (release = resolve));
    const onSync = async (route) => {
      if (route.request().postDataJSON().op === "sync" && !blocked) {
        blocked = true;
        await barrier;
      }
      return route.continue();
    };
    await page.route("**/api/v1", onSync);
    const late = await owner.send("@" + nick + " где встречаемся?", other, {
      thread: root,
    });
    try {
      await until(() => blocked);
      for (let index = 1; index <= 125; index++)
        await owner.send("Программа, пункт " + index, other, { thread: root });
    } finally {
      release();
    }
    await banner.getByText("Вас упомянули в ветке", { exact: true }).waitFor();
    await page.unroute("**/api/v1", onSync);
    assert(!(await banner.innerText()).includes("встречаемся"));
    await banner.getByText("Вас упомянули в ветке", { exact: true }).click();
    await current(late.seq);
    const threadStatus = async () =>
      (await mirror.sync()).rooms.find((r) => r.id === other).discussions[root];
    await until(async () => (await threadStatus()).seen >= late.seq);
    assert(
      (await threadStatus()).count > 90,
      "Opening one old comment cleared the rest of the unread discussion",
    );
    await button(page, "К чату").click();
    await input.waitFor();
    assert.equal(await input.inputValue(), "Останется здесь");
    console.log(
      "PASS",
      label,
      "old mention before 125 fresh comments opens exactly, later replies remain unread",
    );
    assert.deepEqual(err, []);
    console.log(
      "PASS",
      label,
      "all/none, retained counters, current timeline, membership removal and global switch",
    );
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
