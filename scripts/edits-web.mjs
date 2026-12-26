import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { start, clean, Client, url } from "./fixture.mjs";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const exact = (p, value) => p.getByText(value, { exact: true });
const room = "general";
const errors = [];
async function run(browser, mobile) {
  const id = mobile ? "phone" : "desktop";
  const me = await new Client().join("Аня " + id, "anya_" + id);
  const message = "Встреча в пять · " + id;
  const { seq } = await me.send(message);
  const row = async () => (await me.sync()).messages.find((m) => m.seq === seq);
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 640 }
      : { width: 1100, height: 740 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = me.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  await page.goto(url);
  await exact(page, "Общий").click();
  const field = page.getByPlaceholder("Сообщение", { exact: true });
  const edit = async (text) => {
    await exact(page.locator("article .body"), text).click({ button: "right" });
    await exact(page.getByRole("dialog"), "Изменить").click();
    assert.equal(await field.inputValue(), text);
  };
  const draft = "Допишу позже",
    mine = "Встреча в шесть · " + id;
  await field.fill(draft);
  await edit(message);
  await field.fill(mine);
  let count = 0;
  let proceed;
  let notifyHeld;
  const held = new Promise((r) => {
    notifyHeld = r;
  });
  await page.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op !== "edit") return route.continue();
    count++;
    if (count === 1) return route.abort("failed");
    if (count === 2)
      await new Promise((r) => {
        proceed = r;
        notifyHeld();
      });
    return route.continue();
  });
  await page.locator("footer .send").click();
  await page.locator(".editIssue").filter({ hasText: "Нет связи" }).waitFor();
  await button(page, "Скопировать правку").waitFor();
  assert.equal(await field.inputValue(), mine, "lost edit on network failure");
  assert.equal((await row()).text, message);
  console.log("PASS", id, "edit retained after network failure");
  async function leaveAndReturn(value) {
    if (mobile) await button(page, "Назад").click();
    else await page.goBack();
    await field.waitFor({ state: "hidden" });
    await exact(page, "Общий").first().click();
    await field.waitFor();
    assert.equal(
      await field.inputValue(),
      value,
      "lost edit after navigating back",
    );
  }
  await leaveAndReturn(mine);
  await page.locator(".editIssue").filter({ hasText: "Нет связи" }).waitFor();
  const submit = button(page, "Сохранить изменения");
  await submit.click();
  await held;
  assert(await submit.isDisabled());
  await field.press("Control+Enter");
  const newer = mine + " · не опаздывайте";
  await field.fill(newer);
  await leaveAndReturn(newer);
  assert(await submit.isDisabled());
  proceed();
  await exact(page.locator("article .body"), mine).waitFor();
  await page.locator("footer .send[aria-busy=false]").waitFor();
  assert.equal(count, 2);
  assert.equal(await field.inputValue(), newer);
  await submit.click();
  await page.locator(".replyPreview").waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), draft);
  assert.equal((await row()).text, newer);
  console.log(
    "PASS",
    id,
    "single submission, continued typing on slow connection, draft restored",
  );
  const other = await new Client().join("", "anya_" + id, true, me);
  await edit(newer);
  const current = "Давайте завтра в 19:00 у главного входа";
  await other.api("edit", { seq, room, text: current, baseText: newer });
  await field.fill("Собираемся в пятницу после работы");
  await submit.click();
  const compare = button(page, "Сравнить");
  await compare.waitFor();
  assert.equal((await row()).text, current);
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-edit-warning.png",
    });
  await compare.click();
  const comparison = page.locator(".editComparison");
  await exact(comparison, current).waitFor();
  await exact(comparison, "Собираемся в пятницу после работы").waitFor();
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-edit-compare.png",
    });
  assert(
    await comparison.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth + 1 &&
        el.getBoundingClientRect().right <= innerWidth + 1,
    ),
  );
  await button(comparison, "Оставить как в чате").click();
  await page.locator(".replyPreview").waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), draft);
  assert.equal((await row()).text, current);
  await edit(current);
  await field.fill(newer);
  await other.api("edit", {
    seq,
    room,
    text: "В другой раз",
    baseText: current,
  });
  await submit.click();
  await compare.click();
  const saveMine = button(comparison, "Сохранить мой вариант");
  await saveMine.waitFor();
  // A change on a third device while the comparison is open cannot be lost.
  await other.api("edit", {
    seq,
    room,
    text: "Ещё одна правка",
    baseText: "В другой раз",
  });
  await saveMine.click();
  await compare.click();
  await exact(comparison, "Ещё одна правка").waitFor();
  await saveMine.click();
  await page.locator(".replyPreview").waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), draft);
  assert.equal((await row()).text, newer);
  await edit(newer);
  const prefix =
    "Какие планы на следующую неделю? ".repeat(135) + "Встречаемся в ";
  const suffix = " после работы. " + "Обсудим расписание. ".repeat(100);
  const remoteLong = (prefix + "субботу" + suffix).trim();
  const mineLong = prefix + "пятницу" + suffix;
  await other.api("edit", { seq, room, baseText: newer, text: remoteLong });
  await field.fill(mineLong);
  await submit.click();
  await compare.click();
  const marks = comparison.locator("mark");
  await marks.nth(1).waitFor();
  assert.deepEqual(await marks.allTextContents(), ["субботу", "пятницу"]);
  assert.deepEqual(await comparison.locator(":scope > div").allTextContents(), [
    remoteLong,
    mineLong.trim(),
  ]);
  assert(
    await marks.evaluateAll((nodes) =>
      nodes.every((mark) => {
        const text = mark.parentElement;
        return (
          text.scrollTop > 100 &&
          mark.getBoundingClientRect().top >=
            text.getBoundingClientRect().top &&
          mark.getBoundingClientRect().bottom <=
            text.getBoundingClientRect().bottom + 1
        );
      }),
    ),
    "long comparison must open at the changed word",
  );
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-edit-words.png",
    });
  await page.keyboard.press("Escape");
  await comparison.waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), mineLong);
  await field.press("Escape");
  await other.api("edit", { seq, room, baseText: remoteLong, text: newer });
  await edit(newer);
  await other.api("delete", { seq, room });
  await field.fill("Потерянный текст");
  await submit.click();
  await page
    .locator(".editIssue")
    .filter({ hasText: "Сообщение удалено" })
    .waitFor();
  assert.equal(await field.inputValue(), "Потерянный текст");
  await field.press("Escape");
  assert.equal(await field.inputValue(), draft);
  console.log(
    "PASS",
    id,
    "linked device conflict, comparison, both choices and intervening edit or removal",
  );
  const file = await me.upload(
    room,
    "Карта.txt",
    Buffer.from("Встреча в парке"),
  );
  const uploaded = await me.send("", room, { file });
  const card = page.locator("#m" + uploaded.seq);
  const caption = page.getByPlaceholder("Подпись", { exact: true });
  const enterCaption = async (name) => {
    await card.locator(".bubble").click({ button: "right" });
    await exact(page.getByRole("dialog"), name).click();
    await caption.waitFor();
  };
  await enterCaption("Добавить подпись");
  assert(await submit.isDisabled());
  await caption.press("Control+Enter");
  assert(await caption.isVisible());
  await caption.fill("Подойдите к фонтану");
  await submit.click();
  await exact(card, "Подойдите к фонтану").waitFor();
  await field.waitFor();
  assert.equal(await field.inputValue(), draft);
  await enterCaption("Изменить подпись");
  await caption.fill("");
  if (mobile)
    await other.api("edit", {
      room,
      seq: uploaded.seq,
      baseText: "Подойдите к фонтану",
      text: "Жду у фонтана",
    });
  await button(page, "Убрать подпись").click();
  if (mobile) {
    await compare.click();
    await exact(comparison, "Жду у фонтана").waitFor();
    await exact(comparison, "Без подписи").waitFor();
    await button(comparison, "Убрать подпись").click();
  }
  await field.waitFor();
  assert.equal(await field.inputValue(), draft);
  const final = (await other.sync()).messages.find(
    (m) => m.seq === uploaded.seq,
  );
  assert.equal(final.text, "");
  assert.equal(final.file, file);
  assert.equal(await (await other.file(file)).text(), "Встреча в парке");
  console.log(
    "PASS",
    id,
    "file caption, removal, draft recovery and intact file",
  );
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
      await run(browser, mobile);
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await clean();
}
