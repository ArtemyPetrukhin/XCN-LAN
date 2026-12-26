import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, owner, Client, clean, url } from "./fixture.mjs";

const button = (el, name) => el.getByRole("button", { name, exact: true });
async function check(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const member = await new Client().join("Соня Горина", "sofiya_" + id);
  const title = "Съёмочная группа " + id;
  const { id: room } = await owner.api("chat", { title, ids: [member.uid] });
  const mains = [];
  for (let i = 0; i < 29; i++)
    mains.push((await owner.send("План на июнь · " + (i + 1), room)).seq);
  const phrase = "синюю папку";
  const text = "Возьми синюю папку с раскадровкой. Утром встретимся у парома.";
  const { seq: old } = await owner.send(text, room);
  mains.push(old);
  const { seq: thread } = await owner.send("Где соберёмся на рассвете?", room);
  mains.push(thread);
  const { seq: first } = await owner.send("У маяка, на самом верху", room, {
    thread,
  });
  const comments = [first];
  for (let i = 1; i <= 115; i++)
    comments.push((await owner.send("Вариант № " + i, room, { thread })).seq);
  const { seq: last } = await member.send("Хорошо!", room, {
    thread,
    reply: first,
    quoteText: "маяка",
  });
  for (let i = 0; i < 108; i++)
    mains.push(
      (await owner.send("Расписание на понедельник · " + i, room)).seq,
    );
  const { seq: reply } = await member.send("Да, она у меня", room, {
    reply: old,
    quoteText: phrase,
  });
  const saved = await member.api("save", {
    seq: first,
    room: member.uid,
    cid: crypto.randomUUID(),
  });
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1150, height: 740 },
  });
  page.setDefaultTimeout(6200);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = member.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  const box = page.locator(".messages");
  const row = (seq) => box.locator("#m" + seq);
  const field = page.locator(".compose textarea");
  const search = page.locator(".conversationFind input");
  const jump = page.locator(".jumpHeader");
  const current = async (seq) => {
    await box.locator("#m" + seq + "[aria-current=true]").waitFor();
    await page.waitForFunction((seq) => {
      const rect = document.querySelector(".messages")?.getBoundingClientRect();
      const hit = document.getElementById("m" + seq)?.getBoundingClientRect();
      return rect && hit && hit.bottom > rect.top && hit.top < rect.bottom;
    }, seq);
  };
  const shot = async (suffix) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-jump-" + suffix + ".png",
        animations: "disabled",
      });
  };
  const leave = async () => {
    if (mobile) await button(page, "Назад").click();
  };
  const draft = "Завтра привезу реквизит";
  let release;
  try {
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    await field.fill(draft);
    assert.equal(await row(old).count(), 0);
    await row(reply).locator("blockquote").click();
    await current(old);
    assert.equal(await box.locator("article").count(), 41);
    assert.equal(await row(first).count(), 0);
    assert.equal(await row(old).locator(".body mark").textContent(), phrase);
    assert.equal(await page.locator(".overlay").count(), 0);
    await shot("quote");
    const fullSize = page.viewportSize();
    await page.setViewportSize(
      mobile ? { width: 320, height: 270 } : { width: 860, height: 385 },
    );
    await page.waitForTimeout(175);
    await current(old);
    await page.waitForFunction((seq) => {
      const area = document.querySelector(".messages").getBoundingClientRect();
      const hit = document.getElementById("m" + seq).getBoundingClientRect();
      const distance = (hit.top + hit.bottom - area.top - area.bottom) / 2;
      return Math.abs(distance) < area.height * 0.2;
    }, old);
    await page.setViewportSize(fullSize);
    await current(old);
    await button(page, "Раньше в переписке").click();
    await current(mains[9]);
    await button(page, "К исходному").click();
    await current(old);
    await button(page, "Позже в переписке").click();
    await current(mains[49]);
    await button(jump, "К ответу").click();
    await row(reply).waitFor();
    assert.equal(await row(old).count(), 0);
    assert.equal(await field.inputValue(), draft);
    const initial = await box.locator("article").count();
    await button(page, "Загрузить ещё").click();
    await page.waitForFunction(
      (n) => document.querySelectorAll(".messages article").length > n,
      initial,
    );
    assert(await row(mains[100]).count(), "normal history cursor skipped rows");
    console.log(
      "PASS",
      id,
      "quote, exact highlight, adjacent pages and intact history cursor",
    );

    await button(page, "Найти в переписке").click();
    await search.fill("раскадровкой");
    await row(old).locator(".openContext").click();
    await current(old);
    await shot("result");
    await page.goBack();
    await search.waitFor();
    assert.equal(await search.inputValue(), "раскадровкой");
    await row(old).locator(".openContext").click();
    await current(old);
    await button(jump, "К результатам").click();
    assert.equal(await search.inputValue(), "раскадровкой");
    await search.fill("маяка");
    await page.locator(".threadSearchLink").click();
    await current(first);
    assert.equal(await box.locator("article").count(), 21);
    await shot("thread");
    await button(jump, "К результатам").click();
    await search.waitFor();
    assert.equal(await search.inputValue(), "маяка");
    await page.locator(".threadSearchLink").click();
    await current(first);
    await button(jump, "К новым сообщениям").click();
    await row(last).waitFor();
    await field.fill("Набросок в ветке");
    await row(last).locator("blockquote").click();
    await current(first);
    await button(jump, "К ответу").click();
    await row(last).waitFor();
    assert.equal(await field.inputValue(), "Набросок в ветке");
    await button(page, "Назад к чату").click();
    await row(reply).waitFor();
    assert.equal(await field.inputValue(), draft);
    console.log(
      "PASS",
      id,
      "browser back, search return, first of 117 comments, jump to latest and separate drafts",
    );

    let hold = true,
      ready;
    const intercepted = new Promise((resolve) => (ready = resolve));
    const delay = new Promise((resolve) => (release = resolve));
    let reject = true,
      forceFull = false,
      refetched = false;
    await page.route("**/api/v1", async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "around" && hold) {
        hold = false;
        const response = await route.fetch();
        ready();
        await delay;
        return route.fulfill({ response }).catch(() => {});
      }
      if (forceFull && data.op === "sync")
        return route.continue({
          postData: JSON.stringify({ ...data, cursor: 0 }),
        });
      if (forceFull && data.op === "around") refetched = true;
      if (data.op === "around" && reject) {
        reject = false;
        return route.fulfill({ status: 503, json: { error: "Нет связи" } });
      }
      return route.continue();
    });
    await row(reply).locator("blockquote").click();
    await Promise.race([
      intercepted,
      page.waitForTimeout(3500).then(() => {
        throw Error("No context request");
      }),
    ]);
    await button(jump, "К ответу").click();
    await row(reply).waitFor();
    release();
    await page.waitForTimeout(160);
    assert.equal(
      await jump.count(),
      0,
      "Late reply replaced live conversation",
    );
    await row(reply).locator("blockquote").click();
    await button(page, "Попробовать снова").click();
    await current(old);
    await owner.api("edit", {
      room,
      seq: old,
      baseText: text,
      text: "Текст исправлен на другом устройстве",
    });
    await row(old)
      .getByText("Текст исправлен на другом устройстве", { exact: true })
      .waitFor();
    // A full sync contains only recent rows. The selected window can be
    // hundreds of messages older and must be fetched again after reconnect.
    forceFull = true;
    await owner.api("edit", {
      room,
      seq: mains[28],
      baseText: "План на июнь · 29",
      text: "Изменение после перерыва",
    });
    await row(mains[28])
      .getByText("Изменение после перерыва", { exact: true })
      .waitFor();
    forceFull = false;
    assert(refetched);
    await current(old);
    await owner.api("delete", { room, seq: old });
    await row(old).waitFor({ state: "detached" });
    await box.getByText("Сообщение удалено", { exact: true }).waitFor();
    await button(jump, "К ответу").click();
    await row(reply).locator("blockquote").click();
    await box
      .getByText("Исходное сообщение удалено", { exact: true })
      .waitFor();
    await button(jump, "К ответу").click();
    await leave();
    await page.locator("nav").getByText("Избранное").click();
    await button(row(saved.seq), "Открыть оригинал").click();
    await current(first);
    await button(jump, "В избранное").click();
    await row(saved.seq).waitFor();
    await owner.api("member", { room, id: member.uid, role: "remove" });
    await page.waitForTimeout(350);
    await button(row(saved.seq), "Открыть оригинал").click();
    await page
      .getByText("Эта беседа больше недоступна", { exact: true })
      .waitFor();
    assert.equal(await row(first).count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "delayed response, retry, live edit, full resync, deletion, saved source and revoked access",
    );
  } catch (e) {
    await shot("failed");
    console.log("Jump", await jump.allTextContents(), errors);
    throw e;
  } finally {
    release?.();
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
    await check(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
