// Integration with a private fixture. XCN_SERVER is the helper containing the built site.
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { start, clean, cfg, Client, url } from "./fixture.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const exact = (scope, value) => scope.getByText(value, { exact: true });
const dialog = (p) => p.getByRole("dialog");
const field = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const join = async (browser, client, mobile) => {
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 812 },
  });
  page.setDefaultTimeout(7000);
  page.on("pageerror", (err) => {
    console.error(err);
    errors.push(err.message);
  });
  const cookie = client.headers.Cookie;
  await page.context().addCookies([
    {
      url,
      name: cookie.split("=")[0],
      value: cookie.slice(cookie.indexOf("=") + 1),
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(url);
  await exact(page, "Общий").waitFor();
  return page;
};
async function inspect(page, name) {
  await page.waitForTimeout(260);
  const overflow = await page.evaluate(() => {
    const list = [
      document.body,
      ...document.querySelectorAll(
        ".sheet,.taskCard,.taskRow,.taskEditor,.taskFields,.taskMeta,.messages",
      ),
    ];
    return list
      .filter(
        (el) =>
          el.scrollWidth - el.clientWidth > 2 ||
          el.getBoundingClientRect().right > innerWidth + 1,
      )
      .map((x) => x.className);
  });
  assert.deepEqual(overflow, [], name + " horizontal overflow");
  if (await dialog(page).count()) {
    const box = await dialog(page).boundingBox();
    assert(
      box.y >= -1 && box.y + box.height <= page.viewportSize().height + 1,
      name + " clipped",
    );
  }
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
}
const list = (p) => p.locator(".messages .taskCard");
const item = (p, i) => list(p).locator(".taskRow").nth(i);
const state = (p, n) =>
  list(p)
    .locator('[role=progressbar][aria-valuenow="' + n + '"]')
    .waitFor();
const assigned = (p, i, name) => exact(item(p, i), name).waitFor();
async function editList(p) {
  await button(p, "Добавить").click();
  await exact(dialog(p), "Список дел").click();
  const form = dialog(p).locator(".taskEditor");
  await exact(form, "Кто берёт?").waitFor();
  const title = form.locator("#taskTitle");
  const lines = form.locator("textarea");
  const submit = button(form, "Отправить список");
  return { form, title, lines, submit };
}
async function menu(p, label) {
  await list(p).locator(".body").click({ button: "right" });
  await exact(dialog(p), label).click();
}
const errors = [];
let chrome, safari, desktop, phone;
try {
  await start({ ...cfg, port: +process.env.XCN_PORT || 18887 });
  const first = await new Client().join("Мира Соколова", "mira");
  const second = await new Client().join("Лев Зорин", "lev");
  const third = await new Client().join("Анна Новикова", "anna");
  const name = "Редакция";
  const { id: room } = await first.api("chat", {
    title: name,
    ids: [second.uid, third.uid],
  });
  await second.send("Составим план на пятницу?", room);
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  desktop = await join(chrome, first, false);
  phone = await join(safari, second, true);
  for (const p of [desktop, phone]) {
    await exact(p, name).click();
    await field(p).waitFor();
  }
  const heading = "Съёмка фестиваля";
  const entries = [
    "Забрать камеру и штатив",
    "Записать интервью с участниками",
    "Отобрать фотографии",
    "Опубликовать репортаж",
  ];
  const draft = "Не забыть про аккредитацию";
  await field(desktop).fill(draft);
  const { form, title, lines, submit } = await editList(desktop);
  assert(await submit.isDisabled());
  await title.fill("🎬".repeat(121));
  await lines.first().fill(entries[0]);
  assert(await submit.isDisabled());
  await title.fill(heading);
  await lines.first().fill("я".repeat(161));
  assert(await submit.isDisabled());
  await lines.first().fill(Array(21).fill("Пример").join("\n"));
  await form.getByRole("alert").filter({ hasText: "20 задач" }).waitFor();
  assert(await submit.isDisabled());
  await lines.first().fill(entries.join("\n"));
  assert.deepEqual(
    await lines.evaluateAll((nodes) => nodes.map((x) => x.value)),
    entries,
  );
  await lines.last().press("Enter");
  await button(form, "Убрать задачу 5").click();
  await inspect(desktop, "web-task-editor");
  await submit.click();
  await state(phone, 0);
  assert.equal(await field(desktop).inputValue(), draft);
  const { seq, tasks } = (await first.sync()).messages.find(
    (m) => m.room === room && m.tasks,
  );
  assert.deepEqual(
    tasks,
    entries.map((title) => ({ title, done: false, assignee: "" })),
  );
  await button(item(phone, 0), "Беру").tap();
  await assigned(desktop, 0, "Лев Зорин");
  await button(item(phone, 0), "Снять с себя").tap();
  await button(item(desktop, 0), "Беру").waitFor();
  await button(item(phone, 0), "Беру").tap();
  await assigned(desktop, 0, "Лев Зорин");
  await item(desktop, 0).getByRole("checkbox").click();
  await state(phone, 1);
  await item(phone, 0).getByRole("checkbox").tap();
  await state(desktop, 0);
  await assigned(desktop, 0, "Лев Зорин");
  await button(item(desktop, 0), "Освободить задачу").click();
  await button(item(phone, 0), "Беру").waitFor();
  await button(item(phone, 0), "Беру").tap();
  await assigned(phone, 0, "Вы");
  await item(phone, 0).getByRole("checkbox").tap();
  await state(desktop, 1);
  await third.api("task", { room, seq, index: 1, action: "take" });
  await assigned(phone, 1, "Анна Новикова");
  assert.equal(await item(phone, 1).locator("button").count(), 0);
  await button(item(desktop, 2), "Беру").click();
  await assigned(phone, 2, "Мира Соколова");
  await inspect(desktop, "web-tasks");
  await inspect(phone, "ios-tasks");
  await phone.setViewportSize({ width: 320, height: 568 });
  await inspect(phone, "ios-tasks-compact");
  console.log(
    "List editor, paste, bounds, draft, take, release, finish, reopen and permissions passed",
  );
  const changed = heading + " · Пятница";
  await menu(desktop, "Изменить");
  assert.equal(await field(desktop).inputValue(), heading);
  await field(desktop).fill(changed);
  await button(desktop, "Сохранить изменения").click();
  await exact(list(phone), changed).waitFor();
  await state(phone, 1);
  // WebSocket notifications may reach the other device before the original
  // HTTP request is acknowledged. Wait for the submitting editor as well.
  await desktop.locator(".replyPreview").waitFor({state:"hidden"});
  assert.equal(await field(desktop).inputValue(), draft);
  await menu(desktop, "Открыть ветку");
  await desktop.getByPlaceholder("Комментарий", { exact: true }).waitFor();
  await button(desktop, "Ответить на исходное сообщение").click();
  const nested = await editList(desktop);
  await nested.title.fill("После съёмки");
  await nested.lines.first().fill("Сделать резервную копию");
  await nested.submit.click();
  await exact(phone.locator(".threadButton"), "1 комментарий").tap();
  await state(phone, 0);
  await button(item(phone, 0), "Беру").tap();
  await assigned(desktop, 0, "Лев Зорин");
  const [threadItem] = (await first.api("thread", { room, seq })).messages;
  assert.equal(threadItem.reply, seq);
  assert.equal(threadItem.thread, seq);
  assert.equal(threadItem.tasks[0].assignee, second.uid);
  for (const p of [desktop, phone]) {
    await button(p, "Назад к чату").click();
    await state(p, 1);
  }
  await menu(desktop, "В избранное");
  await button(desktop.locator(".dialog header"), "Избранное").click();
  await state(desktop, 1);
  assert.equal(await list(desktop).locator("button").count(), 0);
  await button(desktop, "Добавить").click();
  assert.equal(await exact(dialog(desktop), "Список дел").count(), 0);
  await desktop.keyboard.press("Escape");
  const compact = await editList(phone);
  await compact.title.fill("Собрать оборудование");
  await compact.lines.first().fill("Привезти свет\nПроверить микрофоны");
  await inspect(phone, "ios-task-editor-compact");
  await phone.setViewportSize({ width: 390, height: 844 });
  await inspect(phone, "ios-task-editor");
  await compact.submit.tap();
  await exact(phone.locator(".taskCard"), "Собрать оборудование").waitFor();
  await first.api("task", { room, seq, index: 3, action: "finish" });
  await phone
    .locator(".taskCard")
    .filter({ hasText: changed })
    .locator('[role=progressbar][aria-valuenow="2"]')
    .waitFor();
  await state(desktop, 1);
  assert.deepEqual(errors, []);
  console.log(
    "Title-only editing, threads and replies, frozen snapshots and mobile editor passed",
  );
} catch (err) {
  for (const [name, p] of [
    ["web", desktop],
    ["ios", phone],
  ])
    if (p && process.env.SHOTS)
      await p
        .screenshot({
          path: process.env.SHOTS + "/" + name + "-tasks-error.png",
        })
        .catch(() => {});
  throw err;
} finally {
  await chrome?.close();
  await safari?.close();
  await clean();
}
