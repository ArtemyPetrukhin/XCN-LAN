import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, Client, url } from "./fixture.mjs";
const errors = [];
const sheet = (p) => p.getByRole("dialog");
const button = (p, name) => sheet(p).getByRole("button", { name, exact: true });
const row = (p, name) =>
  p.locator("aside .chat").filter({ has: p.getByText(name, { exact: true }) });
const field = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const search = (p) => sheet(p).getByLabel("Получатель", { exact: true });
const comment = (p) => sheet(p).getByLabel("Комментарий к пересылке");
const sent = (p, text) => p.locator("article").filter({ hasText: text });
const hidden = (p) => sheet(p).waitFor({ state: "detached" });
async function open(p, id) {
  const entry = p.locator("#m" + id);
  await entry.waitFor();
  await entry.focus();
  await p.keyboard.press("Shift+F10");
  await button(p, "Переслать").click();
  await search(p).waitFor();
}
async function confirm(p, who) {
  await sheet(p)
    .locator(".forwardRecipients .row")
    .filter({ hasText: who })
    .first()
    .click();
  await sheet(p).locator(".forwardPreview").first().waitFor();
}
async function snap(p, name) {
  await p.waitForTimeout(180);
  const broken = await p.evaluate(() => {
    const names = [];
    for (const el of document.querySelectorAll(
      ".sheet,.forwardSheet,.forwardRecipients,.forwardReview,.forwardPreview,.forwardPrefs,.forwardTarget,.forwardLabel,.groupFooter,.forwardSheet .row",
    )) {
      if (el.scrollWidth > el.clientWidth + 2) names.push(el.className);
      if (
        el.matches(".sheet,.groupFooter,.forwardTarget") &&
        el.getBoundingClientRect().bottom > innerHeight + 1
      )
        names.push("clipped " + el.className);
    }
    return names;
  });
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
  assert.deepEqual(broken, [], name);
}
async function page(browser, client, mobile) {
  const p = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1160, height: 760 },
  });
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(6200);
  const [name, value] = client.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ url, name, value, sameSite: "Strict", httpOnly: true }]);
  await p.goto(url);
  await row(p, "Общий").waitFor();
  return p;
}
let chrome, safari;
try {
  await start();
  const a = await new Client().join("Лена", "lena");
  const b = await new Client().join("Антон", "anton");
  const c = await new Client().join("Наташа", "natasha");
  const d = await new Client().join("Костя", "kostya");
  const src = (await b.api("chat", { ids: [a.uid], title: "На даче" })).id;
  const dest = (await a.api("chat", { ids: [c.uid], title: "В выходные" })).id;
  const file = await b.upload(src, "Карта.txt", "До встречи на мосту");
  const note = (await b.send("Встречаемся в семь", src, { file })).seq;
  const later = (await b.send("Нужно взять термос", src)).seq;
  const remove = (await b.send("Старое объявление", src)).seq;
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  const desk = await page(chrome, a, false),
    phone = await page(safari, a, true),
    other = await page(safari, c, true);
  await row(phone, "На даче").click();
  await row(desk, "На даче").click();
  await row(other, "В выходные").click();
  await field(phone).fill("Свой черновик");
  await open(phone, note);
  assert.equal(await sheet(phone).getByText("На даче").count(), 0);
  await snap(phone, "phone-forward-picker");
  await confirm(phone, "В выходные");
  await snap(phone, "phone-forward-review");
  await button(phone, "Другой получатель").click();
  await search(phone).fill("выходн");
  await confirm(phone, "В выходные");
  await a.api("member", { room: dest, id: d.uid, role: "member" });
  await button(phone, "Выбрать заново").waitFor();
  await button(phone, "Выбрать заново").click();
  await confirm(phone, "В выходные");
  await comment(phone).fill("✈".repeat(1001));
  assert(await button(phone, "Переслать").isDisabled());
  await comment(phone).fill("У кого есть фонарик?");
  await button(phone, "Без звука").click();
  await snap(phone, "phone-forward-note");
  let lost,
    attempts = 0;
  await phone.route("**/api/v1", async (route) => {
    const command = route.request().postDataJSON()?.op;
    if (command !== "forward" || attempts >= 3) return route.continue();
    attempts++;
    const body = route.request().postDataJSON();
    if (!lost) lost = body;
    assert.deepEqual(body, lost);
    if (attempts === 3) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    if (attempts === 1) return route.abort("failed");
    return route.fulfill({ response, body: "{" });
  });
  await button(phone, "Переслать").click();
  await button(phone, "Проверить отправку").waitFor();
  await snap(phone, "phone-forward-retry");
  assert(await comment(phone).isDisabled());
  const retry = button(phone, "Проверить отправку");
  await retry.click();
  await retry.click();
  await hidden(phone);
  assert.equal(attempts, 3);
  assert.equal(await field(phone).inputValue(), "Свой черновик");
  const copied = sent(other, "Встречаемся в семь");
  await copied
    .locator(".forwardLabel")
    .getByText("Переслано · Антон", { exact: true })
    .waitFor();
  await sent(other, "У кого есть фонарик?").waitFor();
  await snap(other, "phone-forward-arrival");
  const state = await c.sync();
  const found = state.messages.filter((m) => m.cid === lost.cid);
  assert.equal(found.length, 1);
  assert.equal(found[0].silent, true);
  assert.equal(
    await (await c.file(found[0].file)).text(),
    "До встречи на мосту",
  );
  assert.equal((await c.file(file)).status, 403);
  console.log(
    "PASS phone recipient search, stale target, caption, comment, silent mode, lost then truncated reply, same command, linked session, draft and single delivery",
  );
  await desk.locator("#m" + later).focus();
  await desk.keyboard.press("Control+Shift+f");
  await search(desk).waitFor();
  await snap(desk, "desktop-forward-picker");
  await search(desk).fill("@KOSTYA");
  await search(desk).press("Enter");
  await button(desk, "Скрыть автора").click();
  await snap(desk, "desktop-forward-hidden");
  await b.api("edit", { room: src, seq: later, text: "Нужно взять чай" });
  await button(desk, "Переслать").click();
  await button(desk, "Обновить предпросмотр").waitFor();
  assert(!(await d.sync()).messages.some((m) => m.text === "Нужно взять чай"));
  await button(desk, "Обновить предпросмотр").click();
  await sheet(desk)
    .locator(".forwardPreview")
    .getByText("Нужно взять чай")
    .waitFor();
  await comment(desk).fill("Точно!");
  await comment(desk).press("Control+Enter");
  await hidden(desk);
  const direct = (await d.sync()).messages.find(
    (m) => m.text === "Нужно взять чай",
  );
  assert(direct);
  assert.equal(direct.forwardAuthor, undefined);
  assert.equal(direct.uid, a.uid);
  assert.equal(direct.forwarded, true);
  assert.equal(
    (await d.sync()).messages.filter((m) => m.text === "Точно!").length,
    1,
  );
  await row(desk, "Костя").click();
  const anonymous = sent(desk, "Нужно взять чай");
  await anonymous
    .locator(".forwardLabel")
    .getByText("Переслано без имени", { exact: true })
    .waitFor();
  await anonymous.click({ button: "right" });
  assert.equal(await button(desk, "Изменить").count(), 0);
  await desk.keyboard.press("Escape");
  console.log(
    "PASS keyboard @nick, new direct chat, changed content reviewed, hidden original author, immutable copy",
  );
  await row(desk, "На даче").click();
  await open(phone, note);
  await button(phone, "Выбрать ещё").click();
  const selectFrom = (text) =>
    sheet(phone)
      .locator(".forwardSource .row")
      .filter({ hasText: text })
      .first();
  await selectFrom("Встречаемся в семь").click();
  assert(await button(phone, "Выбрать получателя").isDisabled());
  await selectFrom("Нужно взять чай").click();
  await selectFrom("Встречаемся в семь").click();
  await snap(phone, "phone-forward-multiple");
  await button(phone, "Выбрать получателя").click();
  await button(phone, "Выбрано · 2").waitFor();
  await confirm(phone, "В выходные");
  assert.equal(await sheet(phone).locator(".forwardPreview").count(), 2);
  await button(phone, "Скрыть автора").click();
  await button(phone, "Без звука").click();
  await snap(phone, "phone-forward-multiple-review");
  await button(phone, "Переслать").click();
  await hidden(phone);
  const combined = (await c.sync()).messages.filter(
    (m) => m.room === dest && m.forwarded && !m.forwardAuthor,
  );
  assert.deepEqual(
    combined.sort((x, y) => x.seq - y.seq).map((m) => m.text),
    ["Встречаемся в семь", "Нужно взять чай"],
  );
  assert(combined.every((m) => m.silent));
  // Initial sync returns most recent first. Check the actual presentation
  // independently from the stored sequence numbers.
  const copies = other
    .locator("article")
    .filter({ hasText: "Переслано без имени" });
  await copies.nth(1).waitFor();
  assert((await copies.nth(0).innerText()).includes("Встречаемся в семь"));
  assert((await copies.nth(1).innerText()).includes("Нужно взять чай"));
  await other.reload();
  await row(other, "В выходные").click();
  await copies.nth(1).waitFor();
  assert((await copies.nth(0).innerText()).includes("Встречаемся в семь"));
  assert((await copies.nth(1).innerText()).includes("Нужно взять чай"));
  assert.equal(await field(phone).inputValue(), "Свой черновик");
  console.log(
    "PASS mobile select multiple, chronological review, hidden authors, no change to draft",
  );
  const poll = (
    await b.send("Делать длинный или короткий маршрут?", src, {
      options: ["Длинный вариант", "Короткий"],
    })
  ).seq;
  const longTitle = "В субботу — фотосессия в городском парке перед концертом";
  await a.api("chat", { ids: [c.uid], title: longTitle });
  await b.api("vote", { room: src, seq: poll, index: 1 });
  await row(desk, longTitle).waitFor();
  await open(phone, poll);
  await confirm(phone, longTitle);
  const counts = sheet(phone).locator(".forwardLine b");
  assert.deepEqual(await counts.allTextContents(), ["0", "1"]);
  await snap(phone, "phone-forward-poll");
  for (const height of [362, 298]) {
    await phone.setViewportSize({ width: 320, height });
    await snap(phone, "phone-forward-poll-" + height);
    assert(
      await sheet(phone).evaluate((el) => {
        const review = el.querySelector(".forwardReview"),
          name = el.querySelector(".forwardTarget strong"),
          button = el.querySelector(".groupFooter");
        return (
          review.clientHeight >= 40 &&
          name.scrollHeight <= name.clientHeight + 1 &&
          button.getBoundingClientRect().bottom + 4 <=
            el.getBoundingClientRect().bottom
        );
      }),
      "small review must retain the title and send button",
    );
  }
  await button(phone, "Изменить получателя").click();
  await confirm(phone, "@kostya");
  await snap(phone, "phone-forward-identity-298");
  assert(await sheet(phone).getByText("@kostya", { exact: true }).isVisible());
  assert.equal(await phone.locator(".tip").count(), 0);
  await sheet(phone).locator(".forwardTarget").click({ trial: true });
  await phone.setViewportSize({ width: 320, height: 568 });
  await phone.keyboard.press("Escape");
  await hidden(phone);
  console.log(
    "PASS long group title, poll tallies and compact layout above a mobile keyboard",
  );
  await open(desk, remove);
  await confirm(desk, "В выходные");
  await b.api("delete", { room: src, seq: remove });
  await button(desk, "Переслать").click();
  await sheet(desk).getByRole("alert").waitFor();
  assert(
    !(await c.sync()).messages.some((m) => m.text === "Старое объявление"),
  );
  await desk.keyboard.press("Escape");
  await open(desk, later);
  await confirm(desk, "В выходные");
  await b.api("member", { room: src, id: a.uid, role: "remove" });
  await hidden(desk);
  await row(desk, "На даче").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("PASS deleted source rejected, revocation dismisses preview");
} finally {
  await Promise.all([chrome?.close(), safari?.close()]);
  await clean();
}
