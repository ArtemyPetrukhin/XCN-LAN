// Real uploads, with response delivery controlled to exercise navigation races.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, node, owner, dir } from "./fixture.mjs";

async function run(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Кирилл " + id, "test_" + id);
  const other = "Студия " + id;
  const { id: side } = await owner.api("chat", { ids: [me.uid], title: other });
  const context = await browser.newContext({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1100, height: 740 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  await page.context().addCookies([
    {
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
      url,
    },
  ]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const field = page.locator(".dialog footer textarea");
  const chats = (name) =>
    page
      .locator("aside .chat")
      .filter({ has: page.getByText(name, { exact: true }) });
  const back = async () => {
    if (mobile && (await btn("Назад").isVisible())) await btn("Назад").click();
  };
  const open = async (name) => {
    await back();
    await chats(name).click();
    await field.waitFor();
    await page.locator("main > .notice").waitFor({ state: "hidden" });
  };
  const file = (name) =>
    page.locator(".dialog input[type=file]").setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Съёмка · " + name),
    });
  const delivered = async (filename, room = "general") => {
    for (let i = 0; i < 40; i++) {
      const matches = (await owner.sync()).messages.filter(
        (m) => m.filename === filename,
      );
      if (matches.length) {
        assert.equal(matches.length, 1);
        assert.equal(matches[0].room, room);
        return matches[0];
      }
      await page.waitForTimeout(60);
    }
    assert.fail("Пропало вложение при переходе между чатами: " + filename);
  };
  // Hold just the selected response after a real upload. Other rooms stay usable.
  await page.addInitScript(() => {
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
      if (window.deferUpload) {
        window.deferUpload = false;
        const load = this.onload;
        this.onload = (event) => {
          window.uploadStatus = this.status;
          if (this.status === 200)
            window.received = JSON.parse(this.responseText).file;
          window.deliverUpload = () => load.call(this, event);
        };
      }
      return send.apply(this, args);
    };
  });
  const heldFiles = new Map();
  const removedOnDisk = async (name) => {
    const path = heldFiles.get(name);
    assert(path);
    for (let i = 0; i < 80 && existsSync(path); i++)
      await page.waitForTimeout(35);
    assert(!existsSync(path), "cancelled bytes remain on the server: " + name);
  };
  const hold = async (name, refuse = false) => {
    await page.evaluate(() => {
      window.deliverUpload = null;
      window.deferUpload = true;
    });
    if (refuse)
      await page.route(
        "**/api/v1/upload?*",
        (route) =>
          route.fulfill({
            status: 503,
            json: { error: "Повторите позже" },
          }),
        { times: 1 },
      );
    await file(name);
    await page.waitForFunction(() => !!window.deliverUpload);
    assert.equal(
      await page.evaluate(() => window.uploadStatus),
      refuse ? 503 : 200,
    );
    if (!refuse) {
      const file = await page.evaluate(() => window.received);
      heldFiles.set(name, dir + "/files/" + file);
      assert(existsSync(heldFiles.get(name)));
    }
    return () => page.evaluate(() => window.deliverUpload());
  };

  const warned = () =>
    page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  await page.goto(url);
  await open("Общий");
  assert(!(await warned()));
  const initial = "Расписание съёмки " + id;
  const mainName = "Расписание " + id + ".txt";
  const sideDraft = "Для внутреннего обсуждения";
  const sideName = "План " + id + ".txt";
  await field.fill(initial);
  const first = await hold(mainName);
  try {
    await open(other);
    assert(await warned());
    if (!mobile) {
      const prompt = page.waitForEvent("dialog", { timeout: 4000 });
      await page.close({ runBeforeUnload: true });
      const dialog = await prompt;
      assert.equal(dialog.type(), "beforeunload");
      await dialog.dismiss();
      assert(!page.isClosed());
    }
    assert.equal(await page.locator(".transferBar").count(), 0);
    await file(sideName);
    await delivered(sideName, side);
    await field.fill(sideDraft);
  } finally {
    await first();
  }
  assert.equal((await delivered(mainName)).text, initial);
  assert(!(await warned()));
  assert.equal(await field.inputValue(), sideDraft);
  await open("Общий");
  assert.equal(await field.inputValue(), "");
  console.log(
    "PASS",
    id,
    "background delivery, simultaneous second upload and correct rooms and captions",
  );

  const later = "Не потерять мою следующую подпись " + id;
  const duplicate = "Повторный набор " + id + ".txt";
  await field.fill(later);
  const finish = await hold(duplicate);
  await field.evaluate((el) => {
    window.captionInputs = [];
    el.addEventListener("input", () => window.captionInputs.push(el.value));
  });
  await field.fill("Новая версия");
  await field.fill(later);
  const inputs = await page.evaluate(() => window.captionInputs);
  assert(inputs.includes("Новая версия"), "missing first caption input");
  assert.equal(
    inputs.at(-1),
    later,
    "browser did not emit the replacement input",
  );
  assert.equal(
    await field.inputValue(),
    later,
    "caption before releasing server response",
  );
  await finish();
  await delivered(duplicate);
  await page.locator(".transferBar").waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), later);
  await open(other);
  await open("Общий");
  assert.equal(
    await field.inputValue(),
    later,
    "lost new draft with identical contents",
  );
  console.log(
    "PASS",
    id,
    "retyping the same caption creates an independent draft",
  );

  const topic = "Выбор плана " + id;
  const { seq } = await owner.send(topic);
  await owner.send("Какой кадр берём?", "general", { thread: seq });
  const threadButton = page
    .locator("article")
    .filter({ hasText: topic })
    .locator(".threadButton");
  const comment = page.getByPlaceholder("Комментарий", { exact: true });
  await threadButton.click();
  const commentCaption = "Второй кадр";
  await comment.fill(commentCaption);
  const threadName = "Съёмка с длинным названием " + id + ".txt";
  const denied = await hold(threadName, true);
  try {
    await btn("Назад к чату").click();
    await page.getByPlaceholder("Сообщение", { exact: true }).waitFor();
  } finally {
    await denied();
  }
  const link = page.locator(".transferThread");
  await link.waitFor();
  await page.waitForTimeout(260);
  assert(await warned());
  assert.equal(await field.inputValue(), later);
  assert.equal(await page.locator(".transferBar").count(), 0);
  assert(
    await link.evaluate(
      (el) =>
        el.getBoundingClientRect().right <= innerWidth &&
        el.scrollWidth <= el.clientWidth + 1,
    ),
  );
  if (process.env.SHOTS)
    await page.screenshot({
      path: process.env.SHOTS + "/" + id + "-transfer-thread.png",
    });
  await link.click();
  await btn("Повторить загрузку").waitFor();
  assert.equal(await comment.inputValue(), commentCaption);
  await btn("Повторить загрузку").click();
  const posted = await delivered(threadName);
  assert.equal(posted.thread, seq);
  assert.equal(posted.text, commentCaption);
  await page.locator(".transferBar").waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "");
  console.log(
    "PASS",
    id,
    "retry failed comment in the original thread after leaving it",
  );

  const removed = "Закрытая ветка " + id + ".txt";
  const drop = await hold(removed);
  try {
    await owner.api("delete", { room: "general", seq });
    await page.locator(".threadView .deletedThread").waitFor();
  } finally {
    await drop();
  }
  await btn("Назад к чату").click();
  await page.getByPlaceholder("Сообщение", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), later);
  await field.fill("");
  const cancelName = "Архив зимней экспедиции " + id + ".txt";
  const cancel = await hold(cancelName);
  try {
    await back();
    await page.locator("nav").getByText("Настройки", { exact: true }).click();
    await page.getByText("Данные и память", { exact: true }).click();
    const entry = page.locator(".transferList .transferBar");
    await entry.filter({ hasText: cancelName }).waitFor();
    assert.equal(await entry.count(), 1);
    assert(
      await entry.evaluate(
        (el) =>
          el.getBoundingClientRect().right <= innerWidth &&
          el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-transfer-list.png",
      });
    await btn("Отменить загрузку").click();
    await entry.waitFor({ state: "detached" });
  } finally {
    await cancel();
  }
  if (mobile) await btn("Назад").click();
  await page.locator("nav").getByText("Чаты", { exact: true }).click();
  await open(other);
  assert.equal(await field.inputValue(), sideDraft);
  const goneName = "Группа закрыта " + id + ".txt";
  const gone = await hold(goneName);
  try {
    await owner.api("member", { room: side, id: me.uid, role: "remove" });
    await chats(other).waitFor({ state: "detached" });
  } finally {
    await gone();
  }
  await open("Общий");
  await page.waitForTimeout(200);
  const final = (await owner.sync()).messages;
  for (const name of [goneName, removed, cancelName]) {
    await removedOnDisk(name);
    assert(
      !final.some((m) => m.filename === name),
      "late completion reused a cancelled ticket: " + name,
    );
  }
  assert.equal(
    await page.locator(".pending,.transferBar,.transferThread").count(),
    0,
  );
  console.log(
    "PASS",
    id,
    "delete thread, cancel from Settings and lose access during upload",
  );
  const replaceName = "Старая попытка " + id + ".txt";
  const newName = "Новый файл " + id + ".txt";
  const late = await hold(replaceName);
  await btn("Отменить загрузку").click();
  assert(!(await warned()));
  await file(newName);
  await late();
  await delivered(newName);
  await removedOnDisk(replaceName);
  assert(existsSync(heldFiles.get(mainName)));
  const second = await new Client().join("Илья " + id, "next_" + id);
  const oldName = "Вложение другой учётной записи " + id + ".txt";
  const old = await hold(oldName);
  try {
    await page.context().addCookies([
      {
        name: "xcn_" + node,
        value: second.headers.Cookie.split("=")[1],
        httpOnly: true,
        sameSite: "Strict",
        url,
      },
    ]);
    await owner.send("Кто на связи? " + id);
    await page.getByText("В другой вкладке сменился профиль").waitFor();
  } finally {
    await old();
  }
  await btn("Открыть текущий профиль").click();
  await open("Общий");
  assert.equal(await page.locator(".transferBar,.pending").count(), 0);
  const privateMessages = (await owner.sync()).messages;
  assert(
    !privateMessages.some((m) => [oldName, replaceName].includes(m.filename)),
  );
  assert.equal(privateMessages.filter((m) => m.filename === newName).length, 1);
  console.log(
    "PASS",
    id,
    "late response after cancellation, new attachment and session change",
  );
  assert.deepEqual(errors, []);
  await context.close();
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
      await run(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
