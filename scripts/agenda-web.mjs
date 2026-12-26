import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, owner, url, clean } from "./fixture.mjs";
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
async function test(browser, phone) {
  const id = phone ? "phone" : "desktop",
    nick = "agenda_" + id;
  const a = await new Client().join("Катерина", nick),
    b = await new Client().join("", nick, true, a);
  const group = async (title) =>
    (await owner.api("chat", { title, ids: [a.uid] })).id;
  const meeting = await group("У озера"),
    lastTitle = "Сбор у главного входа возле станции и набережной",
    trip = await group(lastTitle),
    gallery = await group("Фотографии");
  const metadata = async (room) =>
    (await b.sync()).rooms.find((x) => x.id === room);
  const queue = async (room) =>
    (await b.api("schedule", { room, mode: "list" })).items;
  const put = (room, text, delta, opt = {}) =>
    b.api("schedule", {
      room,
      mode: "create",
      text,
      sendAt: Math.floor(Date.now() / 1000) + delta,
      cid: crypto.randomUUID(),
      ...opt,
    });
  const original = await owner.send("Выбираем лодку", meeting);
  await put(meeting, "Я тоже хочу", 5000, { reply: original.seq });
  const future = await put(meeting, "Уложил сумки", 3200);
  await owner.api("delete", { room: meeting, seq: original.seq });
  await put(trip, "Куплю чай", 1000);
  await put(gallery, "Присылайте сюда", 2000);
  await b.api("archive", { room: gallery, value: true });
  await owner.send("Кто берёт кофе?", trip);
  assert.equal((await metadata(trip)).unread, 1);
  await b.api("prefs", { key: "theme", value: phone ? 0 : 1 });
  assert(!(await owner.sync()).rooms.some((room) => room.scheduled));
  const p = await browser.newPage({
    isMobile: phone,
    hasTouch: phone,
    viewport: phone
      ? { width: 320, height: 568 }
      : { width: 1210, height: 806 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  const errors = [],
    fetched = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/v1")) {
      const data = req.postDataJSON();
      if (data.op === "schedule" && data.mode === "list")
        fetched.push(data.room);
    }
  });
  p.setDefaultTimeout(7600);
  const open = button(p, "Расписание отправок"),
    panel = p.locator(".schedulePanel"),
    badge = open.locator("span");
  const names = panel.locator(".planRoomSummary strong");
  const enter = (title) =>
    panel.locator(".planRoom").filter({ hasText: title }).click();
  const click = (label) => button(panel, label).click();
  const snap = async (label) => {
    await p.waitForTimeout(220);
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + id + "-agenda-" + label + ".png",
      });
    if (label === "failure") return;
    assert.deepEqual(
      await p.evaluate(() =>
        [
          document.body,
          ...document.querySelectorAll(
            ".sheet,.brand,.planRoom,.schedulePanel,.planList,.planActions",
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
      label + " overflow",
    );
  };
  try {
    await p.goto(url);
    await open.waitFor();
    const drafts = p.getByPlaceholder("Сообщение", { exact: true }),
      draft = "Текст из общего чата";
    if (!phone) {
      await p
        .locator("aside .chat")
        .getByText("Общий", { exact: true })
        .click();
      await drafts.fill(draft);
    }
    await snap("button");
    assert.equal(await badge.innerText(), "4");
    await open.click();
    await names.nth(2).waitFor();
    await snap("all");
    assert.deepEqual(await names.allTextContents(), [
      "У озера",
      lastTitle,
      "Фотографии",
    ]);
    assert.equal(await panel.getByLabel("Архив").count(), 1);
    assert.equal(await panel.locator(".waitingAttention").count(), 1);
    assert.deepEqual(fetched, []);
    await enter(lastTitle);
    await panel.getByText("Куплю чай", { exact: true }).waitFor();
    assert.deepEqual(fetched, [trip]);
    await click("Изменить");
    await panel.getByLabel("Текст запланированного сообщения").fill("Проверю расписание поездов");
    await panel.locator(".planSave").click();
    await panel
      .getByText("Проверю расписание поездов", { exact: true })
      .waitFor();
    await click("К расписанию отправок");
    assert.equal((await metadata(trip)).unread, 1);
    await enter("Фотографии");
    await panel.getByText("Присылайте сюда", { exact: true }).waitFor();
    await click("Отменить отправку");
    await click("Да, отменить");
    await panel.locator(".planEmpty").waitFor();
    await click("К расписанию отправок");
    await names.nth(2).waitFor({ state: "hidden" });
    assert((await metadata(gallery)).archive);
    await enter("У озера");
    await panel.locator(".planList li").nth(1).waitFor();
    await snap("room");
    const paused = (await queue(meeting)).find((q) => q.state === "paused");
    await b.api("schedule", {
      room: meeting,
      mode: "cancel",
      cid: paused.cid,
      version: paused.version,
    });
    await panel.locator(".planList li").nth(1).waitFor({ state: "hidden" });
    await click("К расписанию отправок");
    await names.nth(1).waitFor();
    assert.equal(await panel.locator(".waitingAttention").count(), 0);
    await enter(lastTitle);
    await panel.locator(".planText").waitFor();
    await owner.api("member", { room: trip, id: a.uid, role: "remove" });
    await panel.waitFor({ state: "hidden" });
    await open.click();
    await names.first().waitFor();
    assert.deepEqual(await names.allTextContents(), ["У озера"]);
    await b.api("schedule", {
      room: meeting,
      mode: "cancel",
      cid: future.cid,
      version: future.version,
    });
    await panel.locator(".planEmpty").waitFor();
    await p.keyboard.press("Escape");
    await open.waitFor({ state: "hidden" });
    if (!phone) assert.equal(await drafts.inputValue(), draft);
    assert.equal((await queue(meeting)).length, 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "overview ordered by attention and time, selective loading, edit keeps unread, archive, membership, linked cancel and drafts",
    );
  } catch (error) {
    await snap("failure");
    console.error(errors);
    throw error;
  } finally {
    await p.close();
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
