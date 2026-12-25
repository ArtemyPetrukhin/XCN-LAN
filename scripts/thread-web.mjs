// Integration with a private fixture. XCN_SERVER is the helper containing the built site.
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { start, clean, cfg, Client, url } from "./fixture.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const exact = (scope, value) => scope.getByText(value, { exact: true });
const dialog = (p) => p.getByRole("dialog");
const field = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const join = async (browser, client, mobile) => {
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 812 },
  });
  page.setDefaultTimeout(7000);
  page.on("pageerror", (err) => {
    console.error(err);
    errors.push(err.message);
  });
  const cookie = client.headers.Cookie;
  await page.context().addCookies([
    {
      url,
      name: cookie.split("=")[0],
      value: cookie.slice(cookie.indexOf("=") + 1),
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(url);
  await exact(page, "Общий").waitFor();
  return page;
};
async function inspect(page, name) {
  await page.waitForTimeout(260);
  const overflow = await page.evaluate(() => {
    const list = [
      document.body,
      ...document.querySelectorAll(
        ".sheet,.threadRoot,.threadView,.quotePicker,.threadButton,.replyPreview,.messages",
      ),
    ];
    return list
      .filter(
        (el) =>
          el.scrollWidth - el.clientWidth > 2 ||
          el.getBoundingClientRect().right > innerWidth + 1,
      )
      .map((x) => x.className);
  });
  assert.deepEqual(overflow, [], name + " horizontal overflow");
  if (await dialog(page).count()) {
    const box = await dialog(page).boundingBox();
    assert(
      box.y >= -1 && box.y + box.height <= page.viewportSize().height + 1,
      name + " clipped",
    );
  }
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
}
const comment = (p) => p.getByPlaceholder("Комментарий", { exact: true });
const article = (p, text) => p.locator("article").filter({ hasText: text });
const send = async (p, field, text) => {
  await field.fill(text);
  await button(p, "Отправить").click();
  await exact(p.locator("article .body"), text).waitFor();
};
async function quote(p, text, word) {
  await exact(p.locator("article .body"), text).evaluate((el, w) => {
    const offset = el.textContent.indexOf(w);
    const r = document.createRange();
    r.setStart(el.firstChild, offset);
    r.setEnd(el.firstChild, offset + w.length);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }, word);
  await p.locator(".quoteShortcut").click();
  await p.locator(".replyPreview").waitFor();
  assert(
    (await p.locator(".replyPreview").textContent()).trim().endsWith(word),
  );
}
async function longPressContext(p, bubble, action) {
  // WebKit's touchscreen has no timed press. Exercise the recognizer's timer.
  const touch = (kind) =>
    bubble.evaluate(
      (el, event) =>
        el.dispatchEvent(new Event(event, { bubbles: true, cancelable: true })),
      kind,
    );
  await touch("touchstart");
  await exact(dialog(p), action).waitFor();
  await touch("touchend");
  await exact(dialog(p), action).tap();
}
const errors = [];
let chrome, safari, desktop, phone;
try {
  await start({ ...cfg, port: +process.env.XCN_PORT || 18887 });
  const first = await new Client().join("Мира Соколова", "mira");
  const second = await new Client().join("Лев Зорин", "lev");
  const title = "Редакция";
  const { id: room } = await first.api("chat", { title, ids: [second.uid] });
  const source =
    "На обложку поставим ночной кадр с концерта или общий план зала?";
  const { seq } = await first.send(source, room);
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  desktop = await join(chrome, first, false);
  phone = await join(safari, second, true);
  for (const p of [desktop, phone]) {
    await exact(p, title).click();
    await field(p).waitFor();
  }
  const firstReply = "Выберем вместе в ветке.";
  await quote(desktop, source, "обложку");
  await send(desktop, field(desktop), firstReply);
  await article(phone, firstReply).locator("blockquote").waitFor();
  const normal = (await second.sync()).messages.find(
    (m) => m.text === firstReply,
  );
  assert(!normal.thread);
  assert.equal(normal.reply, seq);
  assert.equal(normal.quote, "обложку");
  const draft = "Не забыть ссылку на альбом";
  await field(desktop).fill(draft);
  await article(desktop, source).locator(".bubble").click({ button: "right" });
  await exact(dialog(desktop), "Открыть ветку").click();
  await comment(desktop).waitFor();
  assert.equal(await comment(desktop).inputValue(), "");
  const firstComment = "На первом фото красивый свет. Я за него!";
  await send(desktop, comment(desktop), firstComment);
  await exact(phone.locator(".threadButton"), "1 комментарий").waitFor();
  assert.equal(await article(phone, firstComment).count(), 0);
  await inspect(phone, "ios-thread-count");
  await phone.locator(".threadButton").tap();
  await article(phone, firstComment).waitFor();
  await longPressContext(
    phone,
    article(phone, firstComment).locator(".bubble"),
    "Цитировать",
  );
  const picker = phone.locator(".quotePicker");
  await button(picker, "свет").tap();
  await inspect(phone, "ios-quote");
  await button(picker, "Цитировать").tap();
  assert(
    (await phone.locator(".replyPreview").textContent())
      .trim()
      .endsWith("свет"),
  );
  const secondComment = "Поддерживаю! Только немного поправлю контраст.";
  await send(phone, comment(phone), secondComment);
  await article(desktop, secondComment).locator("blockquote").waitFor();
  const data = await first.api("thread", { room, seq });
  assert.equal(data.root.comments, 2);
  const [b, a] = data.messages;
  assert.equal(b.thread, seq);
  assert.equal(b.reply, a.seq);
  assert.equal(b.quote, "свет");
  await button(phone, "Цитировать исходное сообщение").tap();
  await button(picker, "ночной").tap();
  await button(picker, "концерта").tap();
  await button(picker, "Цитировать").tap();
  const thirdComment = "Загрузил оригинал в общую папку.";
  await send(phone, comment(phone), thirdComment);
  await article(desktop, thirdComment).locator("blockquote").waitFor();
  const [d] = (await first.api("thread", { room, seq })).messages;
  assert.equal(d.reply, seq);
  assert.equal(d.quote, "ночной кадр с концерта");
  await inspect(phone, "ios-thread");
  await quote(desktop, secondComment, "контраст");
  await inspect(desktop, "web-thread");
  await send(desktop, comment(desktop), "Да, отличная идея.");
  await article(phone, "отличная идея").waitFor();
  console.log(
    "Chrome and mobile WebKit quotes, root and comment replies, live sync and counters passed",
  );
  const localDraft = "Черновик ответа в ветке";
  await comment(desktop).fill(localDraft);
  await button(desktop, "Назад к чату").click();
  await field(desktop).waitFor();
  assert.equal(await field(desktop).inputValue(), draft);
  await exact(desktop.locator(".threadButton"), "4 комментария").waitFor();
  assert.equal(await desktop.locator(".messages article").count(), 2);
  await inspect(desktop, "web-thread-count");
  await button(desktop, "Найти в переписке").click();
  await desktop.getByPlaceholder("Поиск в чате").fill("красивый");
  await desktop.locator(".threadSearchLink").click();
  await comment(desktop).waitFor();
  assert.equal(await comment(desktop).inputValue(), localDraft);
  await second.api("delete", { room, seq: b.seq });
  await article(desktop, secondComment).waitFor({ state: "hidden" });
  await desktop
    .locator(".threadHeading")
    .filter({ hasText: "3 комментария" })
    .waitFor();
  await first.api("delete", { room, seq });
  for (const p of [desktop, phone]) {
    await p.locator(".threadView .deletedThread").waitFor();
    assert.equal(await comment(p).count(), 0);
    await button(p, "Назад к чату").click();
    await p.locator(".deletedThread .threadButton").click();
    await p.locator(".threadView .deletedThread").waitFor();
    await article(p, firstComment).waitFor();
    assert.equal(await comment(p).count(), 0);
  }
  console.log(
    "Draft separation, search, deletion and read-only threads passed",
  );
  // Cold load only has context for the root, history must use a regular message as cursor.
  await phone.close();
  phone = undefined;
  await desktop.close();
  desktop = undefined;
  const { seq: parent } = await first.send("Фотографии с фестиваля", room);
  const marker = "Между корнем и его комментариями";
  await second.send(marker, room);
  for (let i = 1; i <= 104; i++)
    await first.send("Снимок №" + i, room, { thread: parent });
  desktop = await join(chrome, first, false);
  await exact(desktop, title).click();
  await exact(desktop.locator(".threadButton"), "104 комментария").click();
  await exact(desktop.locator("article .body"), "Снимок №104").waitFor();
  assert.equal(await desktop.locator("article").count(), 100);
  await button(desktop, "Предыдущие комментарии").click();
  await exact(desktop.locator("article .body"), "Снимок №1").waitFor();
  assert.equal(await desktop.locator("article").count(), 104);
  await button(desktop, "Назад к чату").click();
  await field(desktop).waitFor();
  assert.equal(
    await desktop.locator("article").filter({ hasText: "Снимок №" }).count(),
    0,
  );
  if (!(await article(desktop, marker).count()))
    await button(desktop, "Загрузить ещё").click();
  await article(desktop, marker).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Independent thread pagination, context-only root and main chat history passed",
  );
} catch (err) {
  for (const [name, p] of [
    ["web", desktop],
    ["ios", phone],
  ])
    if (p && process.env.SHOTS)
      await p
        .screenshot({
          path: process.env.SHOTS + "/" + name + "-thread-error.png",
        })
        .catch(() => {});
  throw err;
} finally {
  await chrome?.close();
  await safari?.close();
  await clean();
}
