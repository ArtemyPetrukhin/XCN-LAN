import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, webkit } from "playwright";
import { start, clean, owner, Client, url, dir } from "./fixture.mjs";

const filename = "Тихая вода · съёмочный план.md";
const sample = `Тихая вода
Воскресенье, 05:30 · Северная пристань

Сцена 1. Первые лучи

В кадре только лодка. Свет идёт сбоку, едва касается борта. У воды ждём, пока пройдёт первый паром. Звук пишем отдельно.

Сцена 2. На берегу

Вера выходит на мостки. В одной руке — термос, в другой — свёрнутый бумажный кораблик. Она смотрит на противоположный берег, улыбается и машет кому-то за кадром.

Сцена 3. Общий план

Отходим к маяку. Снимаем с плеча длинный проход без склеек. Если будет туман, дождёмся просвета в облаках.

В 08:40 сверяем материал и возвращаем лодку.`;
const text =
  sample +
  "\n\n" +
  "По воде плывёт кораблик. 🌿\n".repeat(100) +
  " [а+б]. <b>проверка</b> <i>строка</i> $^{}";
async function check(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Мария " + id, "read_" + id);
  const title = "Съёмки " + id;
  const { id: room } = await owner.api("chat", { title, ids: [me.uid] });
  async function post(name, body) {
    const file = await owner.upload(room, name, body);
    return (await owner.send("", room, { file })).seq;
  }
  await post("Большой.txt", Buffer.alloc(2 * 1024 * 1024 + 1, 65));
  const big = "a".repeat(47999) + "🌿лето" + "\n".repeat(3001) + "Завершение";
  await post("Записи.txt", Buffer.from(big));
  await post("Резерв.log", Buffer.from([65, 0, 66]));
  await post("Старый.csv", Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]));
  await post(
    "Субтитры.SRT",
    Buffer.from("\ufeffТекст 🌟\r\nв две строки", "utf16le"),
  );
  const source = Buffer.from("\ufeff" + text);
  const seq = await post(filename, source);
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1120, height: 790 },
    isMobile: mobile,
    hasTouch: mobile,
    acceptDownloads: true,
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
      value: undefined,
      configurable: true,
    });
    const exec = document.execCommand.bind(document);
    document.execCommand = (cmd, ...args) => {
      if (cmd === "copy") {
        window.copied = document.activeElement.value;
        return true;
      }
      return exec(cmd, ...args);
    };
  });
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const open = (name, root = page) => button("Читать · " + name, root).click();
  const panel = page.locator(".documentReader");
  const close = async () => {
    await button("Закрыть документ").click();
    await panel.waitFor({ state: "detached" });
  };
  const body = panel.locator(".readerContent"),
    field = panel.getByLabel("Найти в тексте");
  const shot = async (suffix) => {
    if (process.env.SHOTS)
      await page.screenshot({
        animations: "disabled",
        path: process.env.SHOTS + "/" + id + "-" + suffix + ".png",
      });
  };
  try {
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await page.locator(".compose textarea").waitFor();
    await page.locator("main > .notice").waitFor({ state: "hidden" });
    await button("Читать · " + filename).waitFor();
    assert.deepEqual(files, [], "documents must only load on click");
    assert.equal(await button("Читать · Большой.txt").count(), 0);
    await page
      .getByText(/Просмотр до 2 МБ/)
      .first()
      .waitFor();
    await shot("documents");
    await page.route("**/api/v1/file/**", (r) => r.abort(), { times: 1 });
    await open(filename);
    await panel.getByText("Не удалось загрузить файл").waitFor();
    await button("Повторить").click();
    await body.waitFor();
    assert.equal(await body.textContent(), text);
    assert.equal(await body.locator("b,i").count(), 0);
    await page.keyboard.press("Control+f");
    assert(await field.evaluate((el) => el === document.activeElement));
    await field.fill("сцена");
    await panel.getByText("1 / 3", { exact: true }).waitFor();
    await field.press("Enter");
    await panel.getByText("2 / 3", { exact: true }).waitFor();
    await button("Увеличить шрифт").click();
    assert.equal(
      await body.evaluate((el) => getComputedStyle(el).fontSize),
      "19px",
    );
    await shot("document");
    assert(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            ".documentReader,.readerPanel,.readerHead,.readerFind,.readerPage,.readerFooter",
          ),
        ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
      "horizontal overflow",
    );
    if (mobile) {
      await field.focus();
      const original = await page.evaluate(() => {
        const style = document.documentElement.style;
        const old = style.getPropertyValue("--vh");
        style.setProperty("--vh", "182px");
        return old;
      });
      await page.waitForFunction(
        () => {
          const frame = document
            .querySelector(".readerPage")
            .getBoundingClientRect();
          const hit = document
            .querySelector(".readerContent mark")
            .getBoundingClientRect();
          return (
            frame.height > 80 &&
            hit.top >= frame.top - 1 &&
            hit.bottom <= frame.bottom + 1
          );
        },
        null,
        { timeout: 1500 },
      );
      await page.evaluate(
        (old) => document.documentElement.style.setProperty("--vh", old),
        original,
      );
    }
    await field.press("Shift+Enter");
    await button("Предыдущее совпадение").click();
    await panel.getByText("3 / 3", { exact: true }).waitFor();
    await button("Следующее совпадение").click();
    await panel.getByText("1 / 3", { exact: true }).waitFor();
    await field.fill("[А+Б].");
    assert.equal(await body.locator("mark").textContent(), "[а+б].");
    assert(
      await panel.locator(".readerPage").evaluate((el) => el.scrollTop > 0),
    );
    await field.fill("$^{}");
    assert.equal(await body.locator("mark").textContent(), "$^{}");
    await field.fill("не существует");
    await panel.getByText("Нет совпадений", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await field.inputValue(), "");
    await button("Копировать весь текст").click();
    await panel.getByText("Скопировано").waitFor();
    assert.equal(await page.evaluate(() => window.copied), text);
    const link = panel.getByRole("link", { name: "Скачать оригинал" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      link.click(),
    ]);
    const path = dir + "/" + id + ".md";
    await download.saveAs(path);
    assert.deepEqual(readFileSync(path), source);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    console.log(
      "PASS",
      id,
      "reader on demand, retry, literal search, copy, zoom and exact download",
    );
    await open("Старый.csv");
    await button("Прочитать как Windows-1251").click();
    assert.equal(await body.textContent(), "Привет");
    await close();
    await open("Резерв.log");
    await panel.getByText("Не удалось распознать текст").waitFor();
    assert.equal(await button("Прочитать как Windows-1251").count(), 0);
    await close();
    await open("Субтитры.SRT");
    await panel.getByText("UTF-16LE · Строк 2", { exact: true }).waitFor();
    assert.equal(await body.textContent(), "Текст 🌟\r\nв две строки");
    await close();
    await open("Записи.txt");
    assert.equal(await body.textContent(), "a".repeat(47999));
    await button("Следующая часть").click();
    assert((await body.textContent()).startsWith("🌿лето"));
    await field.fill("a🌿лето");
    assert.equal(await body.locator("mark").textContent(), "a🌿лето");
    await field.fill("Завершение");
    await body.locator("mark").filter({ hasText: "Завершение" }).waitFor();
    assert(await button("Следующая часть").isDisabled());
    assert(
      await panel
        .locator(".readerFooter")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await button("Копировать весь текст").click();
    assert.equal(
      await page.evaluate((expected) => window.copied === expected, big),
      true,
    );
    await field.fill("a");
    await panel.getByText("1 / 10000+", { exact: true }).waitFor();
    await button("Предыдущее совпадение").click();
    await panel.getByText("10000 / 10000+", { exact: true }).waitFor();
    assert(
      await panel
        .locator(".readerFind")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await close();
    console.log(
      "PASS",
      id,
      "pagination at an emoji, cross-page search, match limit, full copy",
    );
    const thread = (await owner.send("Музыка у реки", room)).seq;
    const file = await owner.upload(
      room,
      "Реплика.txt",
      Buffer.from("Пришли ноты к субботе"),
    );
    const reply = await owner.send("", room, { file, thread });
    await page.locator(".threadButton").click();
    const comment = page.getByPlaceholder("Комментарий", { exact: true });
    await comment.fill("Буду ждать");
    await open("Реплика.txt");
    assert.equal(await body.textContent(), "Пришли ноты к субботе");
    await page.goBack();
    await panel.waitFor({ state: "detached" });
    assert.equal(await comment.inputValue(), "Буду ждать");
    // Hold the actual response until the deletion has synchronized.
    let delayed;
    await page.route(
      "**/api/v1/file/**",
      async (route) => {
        delayed = { route, response: await route.fetch() };
      },
      { times: 1 },
    );
    await open("Реплика.txt");
    for (let attempt = 0; !delayed && attempt < 100; attempt++)
      await page.waitForTimeout(40);
    assert(delayed?.response.ok());
    await owner.api("delete", { room, seq: reply.seq });
    await panel.waitFor({ state: "detached" });
    await delayed.route.fulfill({ response: delayed.response }).catch(() => {});
    assert.equal(await comment.inputValue(), "Буду ждать");
    await page.goBack();
    await page.getByPlaceholder("Сообщение", { exact: true }).waitFor();
    assert.equal(await panel.count(), 0);
    console.log(
      "PASS",
      id,
      "thread draft, back gesture, deletion before file response",
    );
    await page.locator(".identity").click();
    await page.getByText("Вложения", { exact: true }).click();
    const gallery = page.locator(".roomGallery");
    await button("Файлы", gallery).click();
    await open(filename, gallery);
    await body.waitFor();
    await page.goBack();
    await panel.waitFor({ state: "detached" });
    await gallery.waitFor();
    await open(filename, gallery);
    await body.waitFor();
    await owner.api("delete", { room, seq });
    await panel.waitFor({ state: "detached" });
    await button("Читать · " + filename, gallery).waitFor({
      state: "detached",
    });
    assert(await gallery.isVisible(), "gallery unexpectedly closed");
    await open("Субтитры.SRT", gallery);
    await body.waitFor();
    await owner.api("member", { room, id: me.uid, role: "remove" });
    await panel.waitFor({ state: "detached" });
    await gallery.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "CP1251, UTF16, binary, gallery, browser back, deletion and removal while reading",
    );
  } catch (e) {
    await shot("reader-error");
    console.error(errors);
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
