// Run with a freshly built embedded site (same XCN_SERVER / XCN_PORT as visual.mjs).
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { clean, start, url, owner, Client } from "./fixture.mjs";

const errors = [];
const inspect = async (page, name) => {
  await page.waitForTimeout(250);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  const modal = page.getByRole("dialog");
  if (await modal.count()) {
    const bounds = await modal.boundingBox();
    const { width, height } = page.viewportSize();
    assert(
      bounds.x >= -1 &&
        bounds.y >= -1 &&
        bounds.x + bounds.width <= width + 1 &&
        bounds.y + bounds.height <= height + 1,
      name + " panel clipped",
    );
    assert(
      await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      name + " panel overflow",
    );
  }
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
};
const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
const text = (scope, name) => scope.getByText(name, { exact: true });
let browser;
try {
  await start();
  const friend = await new Client().join("Лев Зорин", "lev");
  for (const mobile of [false, true]) {
    browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1280, height: 812 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6500);
    const prefix = mobile ? "ios" : "web";
    const me = await new Client().join(mobile ? "Мила" : "Виктор", prefix);
    const cookie = me.headers.Cookie;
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
    await text(page, "Общий").waitFor();
    const input = page.getByPlaceholder("Сообщение", { exact: true });
    const dialog = page.getByRole("dialog");
    const search = page.getByPlaceholder("Чаты, люди, сообщения");
    if (!mobile) {
      await page.keyboard.press("Control+k");
      await page.waitForFunction(
        () => document.activeElement?.type === "search",
      );
    }
    await search.fill("@lev");
    await page.locator(".list .person").click();
    await text(page.locator(".identity"), "Лев Зорин").waitFor();
    const say = async (s) => {
      await input.fill(s);
      assert.equal(await input.inputValue(),s,"Draft in active chat did not persist");
      await btn(page, "Отправить").click();
      await text(page.locator(".messages .body"), s).waitFor();
    };
    await say("Только для нас");
    const dm = (await friend.sync()).messages.find(
      (x) => x.text === "Только для нас" && x.uid === me.uid,
    );
    assert(dm && dm.room !== "general");
    assert(!(await owner.sync()).messages.some((x) => x.seq === dm.seq));
    if (!mobile) {
      await input.press("ArrowUp");
      assert.equal(await input.inputValue(), "Только для нас");
      await input.fill("Встречаемся утром");
      await input.press("Enter");
      await text(
        page.locator(".messages .body"),
        "Встречаемся утром",
      ).waitFor();
      await page.keyboard.press("Control+f");
      await page.getByPlaceholder("Поиск в чате").waitFor();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+Shift+j");
    } else {
      await btn(page, "Назад").click();
      await page.locator(".brand button").click();
      await btn(dialog, "Группа").click();
    }
    const title = "Киноклуб " + prefix;
    await page.getByPlaceholder("Название группы").fill(title);
    await dialog.locator(".person").filter({ hasText: "Лев Зорин" }).click();
    await inspect(page, prefix + "-group");
    await dialog.getByRole("button", { name: /Создать группу/ }).click();
    await text(page.locator(".identity"), title).waitFor();
    const group = (await friend.sync()).rooms.find((x) => x.title === title);
    assert.equal(group.kind, "group");
    await friend.send("Когда смотрим кино?", group.id);
    // Verify the first incoming message actually reached the new room before replying.
    await text(page.locator(".messages .body"), "Когда смотрим кино?").waitFor();
    await say("Предлагаю выбрать день");
    await text(
      page.locator(".messages .body"),
      "Предлагаю выбрать день",
    ).click();
    await dialog.locator(".quickReactions").waitFor();
    await inspect(page, prefix + "-menu");
    await text(dialog, "🔥").click();
    await page.locator('.react button[aria-pressed="true"]').waitFor();
    assert(
      (await friend.sync()).messages.some(
        (m) => m.room === group.id && m.reactions?.[me.uid] === "🔥",
      ),
    );
    await page.locator(".react button").click();
    await page.locator(".react").waitFor({ state: "hidden" });
    await btn(page, "Добавить").click();
    assert.equal(await text(dialog, "Текст с дождём").count(), 0);
    await page.keyboard.press("Escape");
    if (!mobile) await page.keyboard.press("Control+Alt+p");
    else {
      await btn(page, "Добавить").click();
      await text(dialog, "Опрос").click();
    }
    await dialog
      .getByLabel("Вопрос", { exact: false })
      .first()
      .fill("Какой день удобнее?");
    await dialog.getByLabel("Вариант 1", { exact: true }).fill("Пятница");
    await dialog.getByLabel("Вариант 2", { exact: true }).fill("пятница");
    assert(await btn(dialog, "Создать опрос").isDisabled());
    await dialog.getByLabel("Вариант 2", { exact: true }).fill("Суббота");
    await btn(dialog, "Добавить вариант").click();
    await dialog.getByLabel("Вариант 3", { exact: true }).fill("Воскресенье");
    await dialog.getByRole("switch", { name: "Несколько ответов" }).click();
    await dialog.getByLabel("Срок опроса").selectOption("60");
    await inspect(page, prefix + "-poll-editor");
    await btn(dialog, "Создать опрос").click();
    const poll = page.locator(".messages .poll");
    await poll.waitFor();
    const message = (await friend.sync()).messages.find(
      (x) => x.room === group.id && x.options,
    );
    assert(message?.multiple && !message.anonymous && !!message.expiresAt);
    await friend.api("vote", {
      seq: message.seq,
      room: group.id,
      indices: [0, 2],
    });
    await text(poll, "Результаты · 1").waitFor();
    await text(poll, "Пятница").click();
    await text(poll, "Суббота").click();
    await btn(poll, "Проголосовать").click();
    await text(poll, "Результаты · 2").waitFor();
    await inspect(page, prefix + "-poll");
    await text(poll, "Результаты · 2").click();
    await text(dialog, "@lev").first().waitFor();
    await inspect(page, prefix + "-results");
    await btn(dialog, "Закрыть").click();
    await btn(poll, "Завершить").click();
    await btn(poll, "Завершить опрос").click();
    await poll.getByText(/Завершён/).waitFor();
    assert(await poll.locator(".answer").first().isDisabled());
    await page.locator(".identity").click();
    await text(dialog, "Оформление чата").click();
    await btn(dialog, "Лес").click();
    await btn(dialog, "Оттенок").click();
    await inspect(page, prefix + "-chat-style");
    await btn(dialog, "Готово").click();
    assert.equal(
      await page.locator("html").getAttribute("data-background"),
      "forest",
    );
    if (mobile) await btn(page, "Назад").click();
    await btn(page.locator("nav"), "Настройки").click();
    await text(page, "Оформление").click();
    const rain = page.getByRole("switch", { name: "Сообщения с дождём" });
    assert.equal(await rain.isChecked(), false);
    await rain.click();
    await btn(page, "Светлая").click();
    await btn(page, "Фиолетовый").click();
    await btn(page, "Океан").click();
    await btn(page, "Акцент").click();
    await page.getByLabel("Размер текста").focus();
    await page.keyboard.press("ArrowLeft");
    await inspect(page, prefix + "-custom");
    await page.waitForFunction(
      () =>
        document.documentElement.style.getPropertyValue("--accent") ===
        "#8140bd",
    );
    await btn(page, "Тёмная").click();
    await page.waitForFunction(
      () =>
        document.documentElement.style.getPropertyValue("--accent") ===
        "#b675ff",
    );
    await page.waitForTimeout(450);
    const p = (await me.sync()).settings;
    assert.equal(p.chatStyle.rainEffect, true);
    assert.equal(p.size, 14);
    assert.equal(p.chatStyle.bubbles, "solid");
    assert.equal(p.chatStyle.background, "ocean");
    assert.equal(p.chatStyle.rooms[group.id].background, "forest");
    assert.equal(p.chatStyle.rooms[group.id].bubbles, "tint");
    await page.reload();
    await text(page, title).click();
    assert.equal(
      await poll
        .locator(".body")
        .evaluate((el) => getComputedStyle(el).fontSize),
      "15px",
    );
    assert.equal(
      await page.locator("html").getAttribute("data-background"),
      "forest",
    );
    await page.locator(".identity").click();
    await text(dialog, "Оформление чата").click();
    await btn(dialog, "Использовать общее оформление").click();
    await btn(dialog, "Готово").click();
    assert.equal(
      await page.locator("html").getAttribute("data-background"),
      "ocean",
    );
    await btn(page, "Добавить").click();
    await text(dialog, "Текст с дождём").click();
    await dialog.getByRole("textbox").fill("За окном дождь");
    await btn(dialog, "Отправить с дождём").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator(".rainText").click();
    await text(dialog, "За окном дождь").waitFor();
    await dialog.locator("canvas").waitFor();
    await btn(dialog, "Закрыть").click();
    await text(page.locator(".messages"), "Предлагаю выбрать день").click();
    await text(dialog, "Ответить").click();
    await input.fill("Черновик на потом");
    const openStickers = async () => {
      await btn(page, "Эмодзи").click();
      await btn(dialog, "Стикеры").click();
    };
    const checkPack = async (id, title, name) => {
      assert.equal(
        await btn(dialog, title).getAttribute("aria-pressed"),
        "true",
      );
      const images = dialog.locator(".stickerGrid img");
      assert.equal(await images.count(), 9);
      await images.evaluateAll((nodes) =>
        Promise.all(nodes.map((n) => n.decode())),
      );
      assert(
        await images.evaluateAll(
          (nodes, id) =>
            nodes.every(
              (n, i) =>
                n.naturalWidth === 208 &&
                n.naturalHeight === 208 &&
                n.getAttribute("src") ===
                  "/preview-" + id + "-" + (i + 1) + ".png",
            ),
          id,
        ),
      );
      await inspect(page, prefix + name);
    };
    await openStickers();
    await checkPack("law", "Имею право", "-law-stickers");
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await inspect(page, prefix + "-law-stickers-320");
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await btn(dialog, "Что вообще").click();
    await checkPack("wtf", "Что вообще", "-stickers");
    await btn(dialog, "Стикер · Рыба пошла").click();
    const picture = page.locator(".messages img.chatSticker");
    await picture.waitFor();
    assert.equal(await picture.getAttribute("alt"), "Стикер · Рыба пошла");
    assert.equal(await input.inputValue(), "Черновик на потом");
    const sticker = (await friend.sync()).messages.find(
      (x) => x.sticker === "wtf-1" && x.uid === me.uid,
    );
    assert.equal(sticker.text, "Стикер · Рыба пошла");
    assert.equal(sticker.quote, "Предлагаю выбрать день");
    await picture.click();
    assert.equal(await text(dialog, "Изменить").count(), 0);
    await text(dialog, "🔥").click();
    await page.locator('.react button[aria-pressed="true"]').waitFor();
    await page.waitForFunction(() => {
      const last = document.querySelector(
        ".messages article:last-of-type .react",
      );
      const box = document.querySelector(".messages");
      return (
        last &&
        box &&
        last.getBoundingClientRect().bottom <=
          box.getBoundingClientRect().bottom + 1
      );
    });
    await inspect(page, prefix + "-sticker-message");
    await page.reload();
    await text(page, title).click();
    await openStickers();
    assert.equal(
      await btn(dialog, "Что вообще").getAttribute("aria-pressed"),
      "true",
    );
    await btn(dialog, "Имею право").click();
    await btn(dialog, "Стикер · Центр Вселенной").click();
    const lawPicture = page.locator(
      '.messages img.chatSticker[data-pack="law"]',
    );
    await lawPicture.waitFor();
    await lawPicture.evaluate((img) => img.decode());
    assert.equal(await lawPicture.getAttribute("src"), "/law-1.png");
    assert(await lawPicture.evaluate((img) => img.naturalWidth > 208));
    assert.equal(
      await lawPicture.getAttribute("alt"),
      "Стикер · Центр Вселенной",
    );
    assert.equal(await input.inputValue(), "Черновик на потом");
    const law = (await friend.sync()).messages.find(
      (x) => x.sticker === "law-1" && x.uid === me.uid,
    );
    assert.equal(law.text, "Стикер · Центр Вселенной");
    assert.equal(
      await page.locator('.messages img.chatSticker[data-pack="wtf"]').count(),
      1,
    );
    await inspect(page, prefix + "-law-sticker-message");
    await browser.close();
    console.log(
      prefix +
        " search, direct, group, menu, reactions, poll, results, theme, per-chat overrides, rain, both sticker packs and sync passed",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  if (browser) await browser.close();
  await clean();
}
