import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, owner, clean, url, Client } from "./fixture.mjs";

const by = (p, name) => p.getByRole("button", { name, exact: true });
const current = (p, seq) => p.locator("#m" + seq + "[aria-current=true]");
async function test(browser, mobile) {
  const id = mobile ? "phone" : "desktop";
  const admin = await new Client().join("Маша", "pins_" + id);
  const room = (
    await admin.api("chat", { title: "Праздник на крыше", ids: [owner.uid] })
  ).id;
  const root = (await owner.send("Встречаемся в 18:00 у входа со двора", room))
    .seq;
  const comment = (
    await owner.send("Код домофона отправлю лично", room, { thread: root })
  ).seq;
  const pin = (seq, value) => admin.api("pin", { room, seq, value });
  await pin(root, true);
  await pin(comment, true);
  for (let i = 1; i <= 78; i++)
    await admin.send("Спасибо за приглашение! " + i, room);
  const last = (await admin.send("Всем до вечера!", room)).seq;
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1160, height: 730 },
  });
  const [name, value] = admin.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(6700);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const bar = page.locator(".messagePin");
  const count = bar.locator(".inboxCount");
  const draft = page.locator(".compose textarea");
  const main = page.locator(".messages");
  const action = (seq) => main.locator("#m" + seq + " .bubble").first();
  const row = page
    .locator("aside .chat")
    .getByText("Праздник на крыше", { exact: true });
  const captures = async (key) => {
    assert(
      await page.evaluate(() =>
        [
          document.body,
          document.documentElement,
          document.querySelector(".dialog"),
        ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
      key + " overflow",
    );
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-message-pin-" + key + ".png",
        animations: "disabled",
      });
  };
  try {
    await page.goto(url);
    await row.click();
    await count.getByText("2", { exact: true }).waitFor();
    assert.equal(await main.locator("#m" + root).count(), 0);
    await draft.fill("Захвачу свечи");
    await captures("cold");
    const unread = async () =>
      (await admin.sync()).rooms.find((r) => r.id === room).unread;
    const before = await unread();
    assert(before >= 1);
    await by(bar, "К закреплённому комментарию").click();
    await current(page, comment).waitFor();
    assert.equal(await unread(), before);
    await by(page.locator(".jumpHeader"), "К чату").click();
    await bar.waitFor();
    assert.equal(await draft.inputValue(), "Захвачу свечи");
    const list = by(bar, "Все закреплённые сообщения");
    await list.click();
    const category = page.getByLabel("Тип сообщения");
    await main.locator("#m" + root).waitFor();
    assert.equal(await category.inputValue(), "pinned");
    assert.equal(await main.locator("article,.threadSearchLink").count(), 2);
    await captures("list");
    await main.locator("#m" + root + " .openContext").click();
    await current(page, root).waitFor();
    await by(page.locator(".jumpHeader"), "К результатам").click();
    await main.locator(".threadSearchLink").click();
    await current(page, comment).waitFor();
    await by(page.locator(".jumpHeader"), "К результатам").click();
    await main.locator("#m" + root).waitFor();
    assert.equal(await category.inputValue(), "pinned");
    await by(page, "Закрыть поиск").click();
    await owner.api("edit", {
      room,
      seq: comment,
      text: "Собираемся на крыше, у круглого окна",
    });
    await bar
      .getByText("Собираемся на крыше, у круглого окна", { exact: true })
      .waitFor();
    await owner.api("delete", { room, seq: comment });
    await count.getByText("1", { exact: true }).waitFor();
    await by(bar, "К закреплённому сообщению").click();
    await current(page, root).waitFor();
    await by(page.locator(".jumpHeader"), "К чату").click();
    await bar.waitFor();
    assert.equal(await draft.inputValue(), "Захвачу свечи");
    console.log(
      "PASS",
      id,
      "old pins, comment in context, unread protected, list, return, edit, deletion, draft",
    );
    await action(last).click({ button: "right" });
    await by(page, "Закрепить").click();
    await bar.getByText("Всем до вечера!", { exact: true }).waitFor();
    await count.getByText("2", { exact: true }).waitFor();
    await action(last).click({ button: "right" });
    await by(page, "Открепить").click();
    await count.getByText("1", { exact: true }).waitFor();
    await pin(root, false);
    await bar.waitFor({ state: "detached" });
    assert.equal(await draft.inputValue(), "Захвачу свечи");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "pin and unpin from message, linked clear, menu, mobile width",
    );
  } finally {
    await page.close();
  }
}
let browser;
try {
  await start();
  for (const mobile of [false, true]) {
    browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    await test(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
