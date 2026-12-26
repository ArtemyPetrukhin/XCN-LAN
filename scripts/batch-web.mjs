import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, owner } from "./fixture.mjs";

async function test(browser, mobile) {
  const id = mobile ? "phone" : "desktop";
  const me = await new Client().join("Кира", "batch_" + id);
  const other = "Фото " + id;
  const side = (await owner.api("chat", { ids: [me.uid], title: other })).id;
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1100, height: 720 },
  });
  page.setDefaultTimeout(6200);
  const [name, value] = me.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const input = page.locator(".dialog footer input[type=file]");
  const field = page.locator(".dialog footer textarea");
  const editor = page.locator(".batchEditor");
  const send = editor.locator(".primary");
  const caption = editor.locator("textarea");
  const bar = page.locator(".transferBar");
  const file = (n, empty = false) => ({
    name: n + "-" + id + ".txt",
    mimeType: "text/plain",
    buffer: Buffer.from(empty ? "" : "Файл " + n + " " + id),
  });
  const photo = {
    name: "Кадр-" + id + ".png",
    mimeType: "image/png",
    buffer: readFileSync(process.env.SAMPLE),
  };
  async function open(title) {
    if (mobile && (await button("Назад").isVisible()))
      await button("Назад").click();
    await page
      .locator("aside .chat")
      .filter({ has: page.getByText(title, { exact: true }) })
      .click();
    await field.waitFor();
  }
  async function snap(label) {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-batch-" + label + ".png",
      });
  }
  const attempted = [];
  let reject = "",
    drop = "";
  await page.route("**/api/v1/upload?*", async (route) => {
    const req = route.request(),
      name = new URL(req.url()).searchParams.get("name");
    attempted.push([name, req.headers()["x-xcn-upload"]]);
    if (name === reject) {
      reject = "";
      return route.fulfill({ status: 503, json: { error: "Повторите позже" } });
    }
    if (name === drop) {
      drop = "";
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  async function check(expected, forbidden = [], reader = owner) {
    const names = [...expected, ...forbidden].map((f) => f.name);
    for (let n = 0; n < 70; n++) {
      const selected = (await reader.sync()).messages
        .filter((m) => names.includes(m.filename))
        .sort((a, b) => a.seq - b.seq);
      if (selected.length >= expected.length) {
        assert.deepEqual(
          selected.map((m) => m.filename),
          expected.map((f) => f.name),
        );
        return selected;
      }
      await page.waitForTimeout(65);
    }
    assert.fail("Пропало вложение: " + names.join(", "));
  }
  try {
    await page.goto(url);
    await open("Общий");
    assert(await input.evaluate((el) => el.multiple));
    const note = "Выбрать кадры",
      blank = file("Пустой", true),
      at = file("Встреча"),
      doc = file("Очень длинное название со временем и адресом");
    await field.fill(note);
    await input.setInputFiles([blank, doc, photo, at]);
    await editor.getByRole("alert").waitFor();
    assert(await send.isDisabled());
    assert.equal(await caption.inputValue(), note);
    assert.equal(attempted.length, 0);
    await button("Убрать · " + blank.name).click();
    await button("Выше · " + photo.name).click();
    await editor.locator("img").evaluate((el) => el.decode());
    assert.equal(
      await editor.locator("strong").first().innerText(),
      photo.name,
    );
    assert(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await snap("review");
    await button("Закрыть").click();
    assert.equal(await field.inputValue(), note);
    assert.equal(attempted.length, 0);
    await input.setInputFiles([doc, photo, at]);
    await button("Выше · " + photo.name).click();
    await caption.fill("Фотография и документы");
    drop = doc.name;
    await send.click();
    await button("Повторить загрузку").waitFor();
    assert((await bar.innerText()).includes("2 из 3"));
    assert.equal(attempted.length, 2);
    await snap("failed");
    await open(other);
    await field.fill("Заметка для соседнего чата");
    await open("Общий");
    assert.equal(await field.inputValue(), "");
    await button("Повторить загрузку").click();
    await bar.waitFor({ state: "hidden" });
    const received = await check([photo, doc, at], [blank]);
    assert(received.every((x) => x.room === "general"));
    assert.equal(received[0].text, "Фотография и документы");
    assert(received.slice(1).every((x) => !x.text));
    assert(attempted[1][1] && attempted[1][1] === attempted[2][1]);
    assert.equal(attempted.length, 4);
    await open(other);
    assert.equal(await field.inputValue(), "Заметка для соседнего чата");
    console.log(
      "PASS",
      id,
      "batch, preview, remove, order, lost receipt, retry same ticket, one caption and other room draft",
    );
    const [skipped, one, two, three, four] = [
      "Пропуск",
      "Первый",
      "Второй",
      "Третий",
      "Четвёртый",
    ].map((n) => file(n));
    const topic = "Куда поедем " + id;
    const { seq } = await owner.send(topic, side);
    await owner.send("К морю", side, { thread: seq });
    await page
      .locator("article")
      .filter({ hasText: topic })
      .locator(".threadButton")
      .click();
    await page
      .getByPlaceholder("Комментарий", { exact: true })
      .fill("Фотоотчёт");
    await input.setInputFiles([skipped, one, two]);
    reject = skipped.name;
    await send.click();
    await button("Пропустить файл").click();
    await bar.waitFor({ state: "hidden" });
    const pair = await check([one, two], [skipped]);
    assert(pair.every((m) => m.room === side && m.thread === seq));
    assert(pair[0].text === "Фотоотчёт" && !pair[1].text);
    await input.setInputFiles([three, four]);
    reject = three.name;
    await send.click();
    await button("Пропустить файл").waitFor();
    await button("Отменить оставшиеся загрузки").click();
    await bar.waitFor({ state: "hidden" });
    await button("Назад к чату").click();
    assert.equal(await field.inputValue(), "Заметка для соседнего чата");
    assert(!attempted.some(([n]) => n === four.name));
    await check([one, two], [skipped, three, four]);
    console.log(
      "PASS",
      id,
      "skip first file keeps caption, original thread, cancel remaining, no stray deliveries",
    );
    await input.setInputFiles(
      Array.from({ length: 11 }, (_, i) => file("Список-" + i)),
    );
    await editor.getByRole("alert").waitFor();
    assert(await send.isDisabled());
    await button("Убрать · " + file("Список-1").name).click();
    assert(await send.isEnabled());
    await button("Закрыть").click();
    for (const type of ["drop", "paste"]) {
      const files = [file(type + "a"), file(type + "b")];
      await field.evaluate(
        (el, { type, names }) => {
          const transfer = new DataTransfer();
          for (const name of names)
            transfer.items.add(new File([name], name, { type: "text/plain" }));
          const e = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(
            e,
            type === "drop" ? "dataTransfer" : "clipboardData",
            { value: transfer },
          );
          el.dispatchEvent(e);
        },
        { type, names: files.map((x) => x.name) },
      );
      await send.click();
      const msgs = await check(files);
      assert(msgs.every((x) => x.room === side));
    }
    console.log(
      "PASS",
      id,
      "over limit, remove, drag and clipboard send both files",
    );
    const twin = await new Client().join("", "batch_" + id, true, me);
    const edit = (mode, args) =>
      twin.api("manageCollection", {
        room: me.uid,
        cid: crypto.randomUUID(),
        mode,
        ...args,
      });
    const was = await edit("create", { title: "В дорогу" });
    if (mobile && (await button("Назад").isVisible()))
      await button("Назад").click();
    await page.locator("nav").getByText("Избранное").click();
    await button("Подборки").click();
    await page
      .locator(".overlay .collectionLine .row")
      .getByText("В дорогу", { exact: true })
      .click();
    await field.fill("Загрузить карты");
    const pairFiles = [file("Утром"), file("Вечером")];
    await input.setInputFiles(pairFiles);
    reject = pairFiles[0].name;
    await send.click();
    await button("Повторить загрузку").waitFor();
    await edit("rename", {
      name: "В дорогу",
      version: was.version,
      title: "Путешествие",
    });
    await page
      .locator(".savedTitle")
      .getByText("Путешествие", { exact: true })
      .waitFor();
    await button("Повторить загрузку").click();
    const savedPair = await check(pairFiles, [], twin);
    assert(
      savedPair.every(
        (m) => m.room === me.uid && m.collection === "Путешествие",
      ),
    );
    assert(savedPair[0].text === "Загрузить карты" && !savedPair[1].text);
    assert(
      !(await owner.sync()).messages.some((m) =>
        pairFiles.some((f) => m.filename === f.name),
      ),
    );
    console.log(
      "PASS",
      id,
      "two private attachments follow the same collection after a linked rename",
    );
    assert.deepEqual(errors, []);
  } catch (err) {
    await snap("error");
    throw err;
  } finally {
    await page.context().close();
  }
}
try {
  await start();
  for (const mobile of [false, true]) {
    const browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    try {
      await test(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
