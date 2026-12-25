import { webkit, chromium } from "playwright";
import {
  start,
  stop,
  clean,
  owner,
  cfg,
  dir,
  Client,
  url,
  run,
} from "./fixture.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const out = process.env.SHOTS + "/";
let browser,
  errors = [];
try {
  await start();
  let a = await new Client().join("Лев Зорин", "lev"),
    b = await new Client().join("Яна Лебедева", "yana");
  for (const engine of [webkit, chromium]) {
    browser = await engine.launch(
      engine === chromium
        ? { channel: "chrome", args: ["--no-proxy-server"] }
        : {},
    );
    const mobile = engine === webkit;
    const page = await browser.newPage({
      isMobile: mobile,
      hasTouch: mobile,
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 920 },
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => {
      console.error(e);
      errors.push(e.message);
    });
    page.on("console", (m) => {
      if (m.type() === "error") console.log("console", m.text().slice(0, 160));
    });
    page.on("request", (r) => {
      if (!r.url().startsWith(url) && !r.url().startsWith("data:"))
        errors.push(r.url());
    });
    await page.goto(url);
    const text = (x) => page.getByText(x, { exact: true }).first(),
      btn = (x) => page.getByRole("button", { name: x, exact: true }).first(),
      shot = async (name) => {
        await page.waitForTimeout(360);
        console.log(
          name,
          await page.evaluate(() => [
            document.body.scrollWidth,
            innerWidth,
            document.querySelector(".messages")?.clientHeight,
          ]),
        );
        assert(
          await page.evaluate(() => document.body.scrollWidth <= innerWidth),
        );
        await page.screenshot({ path: out + name + ".png" });
      };
    await btn("Продолжить").waitFor();
    if (mobile) await shot("login");
    await page.getByPlaceholder("Имя").fill(mobile ? "Мила" : "Илья");
    await page.getByPlaceholder("Ник").fill(mobile ? "mila" : "ilya");
    await btn("Продолжить").click();
    await text("Сверьте код").waitFor();
    let q = (await owner.sync()).tickets[0];
    assert.equal(q.code, await page.locator(".code").textContent());
    await owner.api("approve", { id: q.id });
    await text("Общий").click();
    const me = (await owner.sync()).users.find(
      (x) => x.nick === (mobile ? "mila" : "ilya"),
    );
    const input = page.getByPlaceholder("Сообщение", { exact: true });
    const send = async (s) => {
      await input.fill(s);
      await btn("Отправить").click();
      await page
        .locator("article .body")
        .getByText(s, { exact: true })
        .first()
        .waitFor();
    };
    await send("Слышу вас. Как идёт подключение?");
    await a.send("Сеть работает. Проверьте файл.");
    let file = await a.upload(
      "general",
      "Знак.png",
      readFileSync(process.env.SAMPLE),
    );
    await a.send("Готовый вариант", "general", { file });
    let m = await b.send("Вижу с телефона!");
    await owner.api("react", { seq: m.seq, room: "general", emoji: "👍" });
    await page
      .locator("article .body")
      .getByText("Вижу с телефона!")
      .first()
      .waitFor();
    await send("Отлично, спасибо!");
    for (let peer of [a, b, owner]) {
      let r = await peer.api("chat", { ids: [me.id] });
      await peer.send("Соединение установлено", r.id);
    }
    for (let t of ["Дизайн", "Тестирование"]) {
      let r = await owner.api("chat", { title: t, ids: [me.id, a.uid, b.uid] });
      await a.send("Проверим после обеда?", r.id);
    }
    await page.waitForTimeout(4300);
    if (mobile) {
      await shot("web-390");
      await btn("Назад").click();
      await text("Дизайн").waitFor();
      await shot("list-390");
      await btn("Настройки").click();
      await text("Оформление").click();
      await shot("appearance");
      await btn("Назад").click();
      await page.locator("nav").getByText("Чаты").click();
      await text("Общий").click();
      await page.goBack();
      await text("Дизайн").waitFor();
      await text("Общий").click();
      const longLink = await a.send(
        "https://example.invalid/" + "путь".repeat(80),
      );
      for (let [width, height] of [
        [320, 568],
        [430, 932],
        [844, 390],
        [390, 455],
      ]) {
        await page.setViewportSize({ width, height });
        await input.focus();
        await shot("web-" + width + "x" + height);
        assert(await input.isVisible());
        const tail = await page
          .locator(".messages")
          .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
        assert(
          tail < 3,
          "Last message outside viewport at " + width + " by " + tail,
        );
      }
      await a.api("delete", { room: "general", seq: longLink.seq });
    } else {
      await shot("web-1440");
      await page.locator("article .body").last().click();
      await text("В избранное").click();
      await page.locator("nav").getByText("Избранное").click();
      await page
        .getByPlaceholder("Добавить заметку")
        .fill("Сверить результаты теста");
      await btn("Отправить").click();
      await shot("saved");
      await page.locator("nav").getByText("Папки").click();
      await text("Работа").click();
      await shot("folders");
      assert(
        await page
          .locator(".detail .avatar")
          .evaluateAll((els) =>
            els.every((x) => Math.abs(x.clientWidth - x.clientHeight) < 2),
          ),
      );
    }
    await browser.close();
  }
  assert.deepEqual(errors, []);
} finally {
  if (browser) await browser.close();
  await clean();
}
