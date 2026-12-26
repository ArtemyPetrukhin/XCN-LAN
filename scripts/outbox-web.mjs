import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, owner, node, url } from "./fixture.mjs";

async function check(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Полина " + id, "polina_" + id);
  const ctx = await browser.newContext({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1080, height: 720 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  await ctx.addCookies([
    {
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      url,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  const page = await ctx.newPage();
  // Exercise storage-level arbitration even on browsers without a channel
  // to refresh this tab when another composer changes.
  if (mobile)
    await page.addInitScript(() => {
      Object.defineProperty(window, "BroadcastChannel", { value: undefined });
    });
  const errors = [],
    sent = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4800);
  let connections = 0;
  page.on("websocket", () => connections++);
  const reason = "Не удалось записать данные. Проверьте свободное место";
  const one = "Встречаемся в семь. Я забронировала стол на четверых. " + id;
  const two = "До встречи! " + id;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = page.getByPlaceholder("Сообщение", { exact: true });
  const send = async (text) => {
    await field.fill(text);
    await button("Отправить").click();
  };
  const open = async () => {
    await page.goto(url);
    await page
      .locator("aside .chat")
      .getByText("Общий", { exact: true })
      .click();
    await field.waitFor();
    await page.locator("main > .notice").waitFor({ state: "hidden" });
  };
  const delivered = (text) =>
    page.locator("article .body").getByText(text, { exact: true }).waitFor();
  const pending = (text) => page.locator(".pending").filter({ hasText: text });
  let withheld;
  let reject = one,
    rejectFile = false;
  let blockCleanup = false,
    blocked = 0;
  const malformed = "Нет подтверждения " + id;
  await ctx.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op === "cancelUpload" && blockCleanup) {
      blocked++;
      return route.abort("failed");
    }
    if (data.op !== "send") return route.continue();
    sent.push(data);
    if (withheld && data.room === withheld.room) {
      withheld.arrived();
      await withheld.release;
      return route.continue();
    }
    if (data.text === malformed)
      return route.fulfill({ status: 200, json: { ok: true } });
    if ((reject && data.text === reject) || (rejectFile && data.file))
      return route.fulfill({ status: 500, json: { error: reason } });
    return route.continue();
  });
  await open();
  const connected = connections;
  await send(one);
  await send(two);
  try {
    await delivered(two);
    await pending(one).filter({ hasText: reason }).waitFor();
    assert.equal(connected, connections);
  } catch (e) {
    console.error({
      id,
      connections,
      queue: await page.locator(".pending").allTextContents(),
      attempts: sent.map((m) => m.text),
    });
    throw e;
  }
  console.log(
    "PASS",
    id,
    "server write failure does not interrupt later sends",
  );
  await open();
  await pending(one).filter({ hasText: reason }).waitFor();
  assert.equal(sent.filter((m) => m.text === one).length, 1);
  // A cid alone is not proof of delivery. The sender must also match.
  const collision = "Сообщение Веры " + id;
  await owner.send(collision, "general", {
    cid: sent.find((m) => m.text === one).cid,
  });
  await delivered(collision);
  await pending(one).filter({ hasText: reason }).waitFor();
  reject = null;
  const fits = (selector) =>
    page
      .locator(selector)
      .evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <= innerWidth + 1,
      );
  assert(await fits(".messages"));
  assert(await fits(".pending"));
  assert.equal(await page.locator(".outboxAlert").count(), 1);
  await page.waitForTimeout(260);
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-outbox.png",
    });
  await pending(one).click();
  assert(await fits(".outboxDetails"));
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-outbox-details.png",
    });
  await button("Повторить отправку").click();
  await delivered(one);
  await page.locator(".outboxAlert").waitFor({ state: "hidden" });
  const attempts = sent.filter((m) => m.text === one);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].cid, attempts[1].cid);
  assert.equal(
    (await owner.sync()).messages.filter((m) => m.text === one).length,
    1,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    id,
    "failure retained after reload, exact retry and single delivery",
  );

  const restore = button("Вернуть в черновик");
  const fieldText = async (tab, value) => {
    await tab.waitForFunction(
      (v) => document.querySelector(".compose textarea")?.value === v,
      value,
    );
  };
  reject = "Расписание на завтра " + id;
  await send(reject);
  await pending(reject).filter({ hasText: reason }).click();
  await restore.click();
  await fieldText(page, reject);
  await open();
  await fieldText(page, reject);
  assert.equal(await pending(reject).count(), 0);
  assert.equal(sent.filter((m) => m.text === reject).length, 1);
  assert(!(await owner.sync()).messages.some((m) => m.text === reject));
  console.log("PASS", id, "atomic return from outbox to draft across reload");

  reject = "Первый текст " + id;
  await send(reject);
  await pending(reject).filter({ hasText: reason }).click();
  await restore.waitFor();
  const other = await ctx.newPage();
  const newer = "Не затирать этот черновик " + id;
  await other.goto(url);
  await other
    .locator("aside .chat")
    .getByText("Общий", { exact: true })
    .click();
  const secondField = other.getByPlaceholder("Сообщение", { exact: true });
  await secondField.fill(newer);
  const stored = () =>
    other.evaluate(
      () =>
        new Promise((done, fail) => {
          const req = indexedDB.open("xcn", 1);
          req.onerror = () => fail(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("account", "readonly");
            tx.objectStore("account").count();
            tx.oncomplete = () => {
              db.close();
              done();
            };
          };
        }),
    );
  await stored();
  await restore.click();
  await page.locator(".outboxDetails [role=alert]").waitFor();
  await open();
  await fieldText(page, newer);
  await pending(reject).click();
  assert.equal(await restore.count(), 0);
  await button("Убрать из очереди").click();
  const stale = await ctx.newPage();
  await stale.addInitScript(() => {
    Object.defineProperty(window, "BroadcastChannel", { value: undefined });
  });
  await stale.goto(url);
  await stale
    .locator("aside .chat")
    .getByText("Общий", { exact: true })
    .click();
  await fieldText(stale, newer);
  const latest = "Уже новый текст " + id;
  await secondField.fill(latest);
  await stored();
  await stale.getByRole("button", { name: "Отправить", exact: true }).click();
  await delivered(newer);
  await stale.close();
  await open();
  assert.equal(
    await field.inputValue(),
    latest,
    "sending from stale tab erased the newer draft",
  );
  console.log(
    "PASS",
    id,
    "sending from a stale composer only clears the version it used",
  );
  await other.close();
  await field.fill("");
  console.log(
    "PASS",
    id,
    "concurrent draft in another tab is never overwritten",
  );
  await send(malformed);
  await pending(malformed)
    .filter({ hasText: "Сервер не подтвердил отправку" })
    .click();
  await button("Убрать из очереди").click();
  assert.equal(sent.filter((m) => m.text === malformed).length, 1);
  rejectFile = true;
  const filename = "Расчёты и заметки " + id + ".txt";
  await page.locator(".dialog input[type=file]").setInputFiles({
    name: filename,
    mimeType: "text/plain",
    buffer: Buffer.from("материалы встречи"),
  });
  await pending(filename).filter({ hasText: reason }).click();
  assert.equal(await restore.count(), 0);
  rejectFile = false;
  await button("Повторить отправку").click();
  await page.locator("article").filter({ hasText: filename }).waitFor();
  const uploaded = (await owner.sync()).messages.filter(
    (m) => m.filename === filename,
  );
  assert.equal(uploaded.length, 1);
  const uploads = sent.filter((m) => m.file);
  assert.equal(uploads.length, 2);
  assert(
    uploads.every(
      (m) => m.cid === uploaded[0].cid && m.file === uploaded[0].file,
    ),
  );
  console.log(
    "PASS",
    id,
    "invalid receipt retained, file identified and retried without re-upload",
  );

  rejectFile = blockCleanup = true;
  const cancelled = "Не отправлять " + id + ".txt";
  await page.locator(".dialog input[type=file]").setInputFiles({
    name: cancelled,
    mimeType: "text/plain",
    buffer: Buffer.from("не публикуем"),
  });
  await pending(cancelled).filter({ hasText: reason }).click();
  const dropped = sent.find((m) => m.filename === cancelled);
  assert(dropped.uploadTicket);
  await button("Убрать из очереди").click();
  for (let i = 0; i < 60 && !blocked; i++) await page.waitForTimeout(40);
  assert(blocked, "expected cancellation on outbox removal");
  assert.equal((await me.file(dropped.file)).status, 200);
  if (mobile) await button("Назад").click();
  await page.locator("nav").getByText("Настройки", { exact: true }).click();
  await page.getByText("Данные и память", { exact: true }).click();
  const retryCleanup = button("Повторить отмену");
  await retryCleanup.waitFor();
  assert(await fits(".uploadCleanup"));
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-upload-cleanup.png",
    });
  const prior = blocked;
  await retryCleanup.click();
  for (let i = 0; i < 60 && blocked === prior; i++)
    await page.waitForTimeout(40);
  assert(blocked > prior);
  await retryCleanup.waitFor();
  blockCleanup = rejectFile = false;
  await open();
  for (let i = 0; i < 60 && (await me.file(dropped.file)).status === 200; i++)
    await page.waitForTimeout(40);
  assert.equal((await me.file(dropped.file)).status, 403);
  assert.equal((await me.file(uploaded[0].file)).status, 200);
  assert.equal(sent.filter((x) => x.cid === dropped.cid).length, 1);
  console.log(
    "PASS",
    id,
    "outbox cancellation survives a network error and page reload",
  );

  // The same room can have an unrelated draft in a comment thread. A
  // failed first comment must remain reachable even with zero replies.
  const roomDraft = "Основной черновик " + id;
  reject = "Обсудим в комментариях " + id;
  await field.fill(roomDraft);
  const root = page.locator("article").filter({ hasText: collision });
  const thread = async () => {
    await root.locator(".bubble").click({ button: "right" });
    await page
      .locator(".sheet")
      .getByText("Открыть ветку", { exact: true })
      .click();
    await page.getByPlaceholder("Комментарий", { exact: true }).waitFor();
  };
  await thread();
  const comment = page.getByPlaceholder("Комментарий", { exact: true });
  await comment.fill(reject);
  await button("Отправить").click();
  await pending(reject).filter({ hasText: reason }).waitFor();
  assert.equal(await page.locator(".threadEmpty").count(), 0);
  await button("Назад к чату").click();
  await fieldText(page, roomDraft);
  assert.equal(await pending(reject).count(), 0);
  await thread();
  await pending(reject).click();
  await restore.click();
  await fieldText(page, reject);
  reject = null;
  await button("Отправить").click();
  await delivered("Обсудим в комментариях " + id);
  await button("Назад к чату").click();
  await fieldText(page, roomDraft);
  const threadMessage = (await owner.sync()).messages.filter(
    (m) => m.text === "Обсудим в комментариях " + id,
  );
  assert.equal(threadMessage.length, 1);
  assert.equal(
    threadMessage[0].thread,
    (await owner.sync()).messages.find((m) => m.text === collision).seq,
  );
  console.log(
    "PASS",
    id,
    "failed first comment restores to its own field, main draft retained",
  );

  const title = "Заметки " + id;
  const { id: room } = await owner.api("chat", { title, ids: [me.uid] });
  if (mobile) await button("Назад").click();
  await page.locator("aside .chat").getByText(title, { exact: true }).click();
  const text = "Не терять этот текст " + id;
  let release, arrived;
  const requested = new Promise((resolve) => {
    arrived = resolve;
  });
  withheld = {
    room,
    arrived,
    release: new Promise((resolve) => {
      release = resolve;
    }),
  };
  try {
    await send(text);
    await Promise.race([requested, page.waitForTimeout(3000)]);
    assert.equal(sent.at(-1).text, text);
    await owner.api("member", { room, id: me.uid, role: "remove" });
    await page
      .locator("aside .chat")
      .getByText(title, { exact: true })
      .waitFor({ state: "detached" });
  } finally {
    release();
  }
  await page.locator("nav").getByText("Настройки", { exact: true }).click();
  await page.getByText("Данные и память", { exact: true }).click();
  const entry = page.locator(".outboxList .pending").filter({ hasText: text });
  await entry.filter({ hasText: "Нет доступа к беседе" }).waitFor();
  assert.match(await entry.innerText(), /Чат недоступен/);
  assert(await fits(".outboxList"));
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-outbox-list.png",
    });
  await entry.click();
  await button("Копировать текст").waitFor();
  assert.equal(await button("Повторить отправку").count(), 0);
  await button("Убрать из очереди").click();
  await entry.waitFor({ state: "detached" });
  assert(!(await owner.sync()).messages.some((m) => m.text === text));
  console.log(
    "PASS",
    id,
    "removed from group during send, recoverable text in Settings without stale access",
  );
  assert.deepEqual(errors, []);
  await ctx.close();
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
      await check(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
