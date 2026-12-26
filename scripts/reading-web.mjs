import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, owner, url, Client } from "./fixture.mjs";
const intro =
  "От причала до маяка\n\nНа этот раз снимаем без музыки. Оставим шум воды, ветер и далёкий стук в мастерской. Нужно, чтобы зритель сам догадался, кто ждёт на том берегу.";
const section =
  "\nОтход парома в 05:40. Снимаем с верхней палубы. Маленькую камеру оставляем на причале.\n";
const phrase = "утренний свет 🌿";
const link = "https://example.invalid/summer";
const btn = (root, name) => root.getByRole("button", { name, exact: true });
async function select(body, needle) {
  await body.evaluate((el, needle) => {
    const source = el.textContent,
      at = source.indexOf(needle);
    if (at < 0) throw new Error("quoted string missing");
    const cursor = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let pos = 0;
    while (cursor.nextNode()) {
      const node = cursor.currentNode,
        end = pos + node.length;
      if (pos <= at && end > at) range.setStart(node, at - pos);
      if (pos < at + needle.length && end >= at + needle.length) {
        range.setEnd(node, at + needle.length - pos);
        break;
      }
      pos = end;
    }
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }, needle);
}
async function check(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const nick = "sonya_" + id;
  const me = await new Client().join("Соня", nick);
  const title = "Съёмочная группа";
  const { id: room } = await owner.api("chat", { title, ids: [me.uid] });
  const source =
    intro +
    section.repeat(12) +
    "\nЛовим " +
    phrase +
    " на воде. @" +
    nick +
    ", пришлёшь кадры?\n" +
    link;
  const row = (p, seq) => p.locator("#m" + seq);
  const urlText = "https://example.invalid/somewhere/" + "private".repeat(92);
  const urlMessage = (await owner.send(urlText, room)).seq;
  const emojiText = "👩‍💻е\u0301".repeat(390);
  const emoji = (await owner.send(emojiText, room)).seq;
  const many = (await owner.send("!\n".repeat(5800) + "Финал", room)).seq;
  const caption = intro + section.repeat(10) + "📸";
  const file = await owner.upload(
    room,
    "Выдержка.txt",
    Buffer.from("Файл к длинной подписи"),
  );
  const attach = (await owner.send(caption, room, { file })).seq;
  const { seq } = await owner.send(source, room);
  const comment = await owner.send(
    "Для озвучки " + section.repeat(10) + "Проверим роль капитана.",
    room,
    { thread: seq },
  );
  // Start with the fixture read. The assertions below exercise the next
  // incoming message and the full-screen reader covering it.
  await me.api("ack", { room, seq, read: true });
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1160, height: 820 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const [name, value] = me.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(6500);
  const errors = [],
    files = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/file/")) files.push(r.url());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  const reader = page.locator(".messageReader");
  const content = reader.locator(".readerContent");
  const field = page.locator(".compose textarea");
  const timeline = page.locator(".messages");
  const close = async () => {
    await btn(reader, "Закрыть сообщение").click();
    await reader.waitFor({ state: "detached" });
  };
  const open = async (id) => {
    await btn(row(page, id), "Читать целиком").click();
    await content.waitFor();
  };
  const shot = async (suffix) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-" + suffix + ".png",
        animations: "disabled",
      });
  };
  try {
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await field.waitFor();
    await page.locator("main > .notice").waitFor({ state: "hidden" });
    await row(page, seq).locator(".threadButton").waitFor();
    assert.equal(await timeline.locator(".readWhole").count(), 5);
    assert.equal(
      await row(page, urlMessage).locator(".body a").getAttribute("href"),
      urlText,
    );
    const chunk = await row(page, emoji).locator(".body").textContent();
    assert(
      !chunk.includes("�") &&
        emojiText.startsWith(chunk) &&
        (chunk.endsWith("\u0301") || chunk.endsWith("💻")),
    );
    assert((await row(page, many).boundingBox()).height < 288);
    assert(
      await timeline.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    const tag = row(page, seq).locator(".mentionLink");
    assert.equal(await tag.textContent(), "@" + nick);
    await shot("excerpt");
    await open(many);
    assert.equal((await content.textContent()).split("\n").length, 5801);
    await reader.getByLabel("Найти в тексте").fill("финал");
    assert.equal(await content.locator("mark").textContent(), "Финал");
    await close();
    await open(attach);
    assert.equal(await content.textContent(), caption);
    assert.deepEqual(
      files,
      [],
      "reading a caption should not download its file",
    );
    await close();
    await btn(row(page, attach), "Читать · Выдержка.txt").click();
    await page
      .locator(".readerContent")
      .getByText("Файл к длинной подписи")
      .waitFor();
    await btn(page, "Закрыть документ").click();
    await field.fill("Отправлю к восьми");
    await row(page, seq).scrollIntoViewIfNeeded();
    const position = await timeline.evaluate((el) => el.scrollTop);
    await open(seq);
    assert.equal(await content.textContent(), source);
    assert.equal(
      await reader.getByLabel("Найти в тексте").inputValue(),
      "@" + nick,
    );
    assert.equal(
      await content.locator(".mentionLink mark").textContent(),
      "@" + nick,
    );
    assert.equal(await content.locator("a").getAttribute("href"), link);
    await page.goBack();
    await reader.waitFor({ state: "detached" });
    assert(
      Math.abs((await timeline.evaluate((el) => el.scrollTop)) - position) < 4,
      "lost reading position",
    );
    await open(seq);
    const search = reader.getByLabel("Найти в тексте");
    await search.fill("свет");
    assert.equal(await content.locator("mark").textContent(), "свет");
    await btn(reader, "Копировать весь текст").click();
    assert.equal(await page.evaluate(() => window.copied), source);
    await select(content, source.slice(0, 560));
    await btn(reader, "Выделите до 500 знаков").waitFor();
    assert(await btn(reader, "Выделите до 500 знаков").isDisabled());
    await select(content, phrase);
    const reply = btn(reader, "Цитировать выделенное");
    await reply.waitFor();
    await shot("reading");
    if (mobile) await reply.tap();
    else await reply.click();
    await reader.waitFor({ state: "detached" });
    await page.locator(".replyPreview").filter({ hasText: phrase }).waitFor();
    assert.equal(await field.inputValue(), "Отправлю к восьми");
    await btn(page, "Отправить").click();
    await page
      .locator(".messages article.own blockquote")
      .filter({ hasText: phrase })
      .waitFor();
    const delivered = (await owner.sync()).messages.filter(
      (x) =>
        x.room === room && x.reply === seq && x.text === "Отправлю к восьми",
    );
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].quote, phrase);
    const memberState = async () =>
      (await me.sync()).rooms.find((r) => r.id === room);
    const waitRead = async (seq) => {
      for (let i = 0; i < 60; i++) {
        if ((await memberState()).seen >= seq) return;
        await page.waitForTimeout(50);
      }
      assert.fail("no receipt when row visible");
    };
    await waitRead(delivered[0].seq);
    await open(seq);
    const later = await owner.send("Напомни про батарейки", room);
    await row(page, later.seq).waitFor({ state: "attached" });
    for (let i = 0; i < 50 && (await memberState()).got < later.seq; i++)
      await page.waitForTimeout(40);
    assert((await memberState()).got >= later.seq);
    assert(
      (await memberState()).seen < later.seq,
      "read hidden message under dialog",
    );
    await close();
    await waitRead(later.seq);
    console.log(
      "PASS",
      id,
      "receipt only when the incoming message becomes visible after reading",
    );
    console.log(
      "PASS",
      id,
      "folded URL, emoji, 5801 lines, caption, mention, return, full copy and selected quote",
    );
    await row(page, seq).locator(".threadButton").click();
    const thread = page.getByPlaceholder("Комментарий", { exact: true });
    await thread.fill("И голос за кадром");
    await btn(page.locator(".threadRoot"), "Читать целиком").click();
    assert.equal(await content.textContent(), source);
    await page.goBack();
    await reader.waitFor({ state: "detached" });
    await open(comment.seq);
    await btn(reader, "Ответить").click();
    await page.locator(".replyPreview").waitFor();
    assert.equal(await thread.inputValue(), "И голос за кадром");
    await btn(page, "Отправить").click();
    await page
      .locator(".threadView article.own")
      .getByText("И голос за кадром", { exact: true })
      .waitFor();
    assert(
      (await owner.api("thread", { seq, room })).messages.some(
        (x) =>
          x.thread === seq &&
          x.reply === comment.seq &&
          x.text === "И голос за кадром",
      ),
    );
    await btn(page, "Назад к чату").click();
    await page.getByPlaceholder("Сообщение", { exact: true }).waitFor();
    await btn(page, "Найти в переписке").click();
    const find = page.getByPlaceholder("Поиск в чате");
    await find.fill("УТРЕННИЙ");
    await row(page, seq).locator(".body mark").waitFor();
    assert.equal(
      await row(page, seq).locator(".body mark").textContent(),
      "утренний",
    );
    await open(seq);
    assert.equal(await content.locator("mark").textContent(), "утренний");
    await select(content, phrase);
    await reply.waitFor();
    const newer = source.replace("утренний", "вечерний");
    await owner.api("edit", { room, seq, text: newer, baseText: source });
    await content.filter({ hasText: "вечерний" }).waitFor();
    await btn(reader, "Ответить").waitFor();
    assert.equal(await content.textContent(), newer);
    await owner.api("delete", { room, seq });
    await reader.waitFor({ state: "detached" });
    await find.fill("");
    await find.press("Escape");
    await find.waitFor({ state: "hidden" });
    await me.api("prefs", { key: "theme", value: 0 });
    await me.api("prefs", { key: "size", value: 23 });
    await me.api("prefs", {
      key: "chatStyle",
      value: {
        bubbles: "solid",
        shape: "tail",
        ink: "#b675ff",
        rainEffect: true,
      },
    });
    const own = (
      await me.send(
        intro + section.repeat(9) + "\nТекст на светлом фоне.",
        room,
      )
    ).seq;
    const rain = (
      await me.send(intro + section.repeat(3) + "\nДождь.", room, {
        rain: true,
      })
    ).seq;
    await page.locator('html[data-theme="light"]').waitFor();
    await row(page, rain).locator(".rainText").waitFor();
    await row(page, own).scrollIntoViewIfNeeded();
    await row(page, own).locator(".readWhole").waitFor();
    assert(
      await field.evaluate((el) => {
        const style = getComputedStyle(el);
        return (
          parseFloat(style.fontSize) === 23 &&
          el.clientHeight + 1 >= parseFloat(style.lineHeight)
        );
      }),
      "composer height did not follow larger type",
    );
    await shot("excerpt-light");
    for (const q of [own, rain]) {
      assert(
        await row(page, q).evaluate((el) => {
          const btn = el.querySelector(".readWhole").getBoundingClientRect();
          const time = el.querySelector(".time").getBoundingClientRect();
          return (
            el.scrollWidth <= el.clientWidth + 1 &&
            (btn.right <= time.left + 1 || btn.bottom <= time.top + 1)
          );
        }),
        "button/time overlap",
      );
    }
    await open(own);
    await btn(reader, "Выбрать цитату").click();
    await page.locator(".quotePicker").waitFor();
    await btn(page.locator(".quotePicker"), "маяка").first().click();
    await btn(page.locator(".quotePicker"), "Цитировать").click();
    await page.locator(".replyPreview").filter({ hasText: "маяка" }).waitFor();
    const arrow = btn(page, "К новым");
    if (await arrow.isVisible()) {
      const pos = await arrow.boundingBox(),
        box = await timeline.boundingBox();
      assert(
        pos.y + pos.height <= box.y + box.height,
        "jump button covers reply actions",
      );
      await field.fill("Многострочный черновик\n".repeat(5));
      await shot("reading-reply");
      const next = await arrow.boundingBox();
      const list = await timeline.boundingBox();
      assert(
        next.y + next.height <= list.y + list.height,
        "jump button covers multi-line draft",
      );
      const previous = await page.evaluate(() => {
        const style = document.documentElement.style;
        const previous = style.getPropertyValue("--vh");
        style.setProperty("--vh", "286px");
        return previous;
      });
      await page.waitForFunction(
        () => {
          const el = document.querySelector(".compose textarea");
          return (
            el.clientHeight < 50 &&
            document.querySelector(".messages").clientHeight >= 65
          );
        },
        null,
        { timeout: 2000 },
      );
      await shot("reading-keyboard");
      await page.evaluate(
        (old) => document.documentElement.style.setProperty("--vh", old),
        previous,
      );
      await page.waitForFunction(
        () => document.querySelector(".compose textarea").clientHeight > 100,
      );
    }
    await btn(page, "Отмена").click();
    console.log(
      "PASS",
      id,
      "light theme, large font, custom bubble, rain and quote picker",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "thread root and comment reader, draft, quote target, contextual search, same-length edit and deletion",
    );
  } catch (e) {
    console.error(errors);
    await shot("reading-error");
    throw e;
  } finally {
    await page.context().close();
  }
}
try {
  await start();
  await owner.sync();
  for (const mobile of [false, true]) {
    const browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    try {
      await check(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
