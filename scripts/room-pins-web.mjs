import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, Client, owner, url } from "./fixture.mjs";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const dialog = (p) => p.getByRole("dialog");
const row = (p, name) =>
  p
    .locator("aside button.chat")
    .filter({ has: p.getByText(name, { exact: true }) });
const emit = (el, kind) =>
  el.evaluate(
    (target, event) =>
      target.dispatchEvent(
        new Event(event, { bubbles: true, cancelable: true }),
      ),
    kind,
  );
const errors = [];
async function login(browser, user, mobile) {
  const p = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1152, height: 710 },
  });
  p.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = user.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  p.setDefaultTimeout(6000);
  await p.goto(url);
  await row(p, "Свои").waitFor();
  return p;
}
async function shot(p, name) {
  await p.waitForTimeout(180);
  assert(
    !(await p.evaluate(
      () =>
        document.documentElement.scrollWidth > innerWidth ||
        Array.from(document.querySelectorAll(".chat,.sheet,.sheet .row")).some(
          (n) => n.scrollWidth > n.clientWidth + 1,
        ),
    )),
  );
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
}
async function top(p, ...expected) {
  try {
    await p.waitForFunction(
      (names) => {
        const all = Array.from(
          document.querySelectorAll("aside .chat .chatName strong"),
        );
        return names.every((name, i) => all[i]?.textContent === name);
      },
      expected,
      { timeout: 5500 },
    );
  } catch (e) {
    console.log(
      "wanted",
      expected,
      "got",
      await p.locator("aside .chat .pair strong").allInnerTexts(),
    );
    throw e;
  }
}
const checkPin = (p, name, present = true) =>
  row(p, name)
    .locator('[aria-label="Закреплённый чат"]')
    .waitFor({ state: present ? "visible" : "hidden" });
async function context(p, title, action, method = "click", screenshot = "") {
  const target = row(p, title);
  await target.scrollIntoViewIfNeeded();
  if (method === "key") await target.press("Shift+F10");
  else if (method === "hold") {
    await emit(target, "touchstart");
    await dialog(p).waitFor();
    assert.equal(
      await emit(target, "touchend"),
      false,
      "press must consume followup click",
    );
  } else await target.click({ button: "right" });
  await button(dialog(p), action).waitFor();
  if (screenshot) await shot(p, screenshot);
  await button(dialog(p), action).click();
  await dialog(p).waitFor({ state: "hidden" });
}
let desktop, phone;
try {
  await start();
  const a = await new Client().join("Оля", "ola");
  const b = await new Client().join("", "ola", true, a);
  await a.api("prefs", { key: "notify", value: false });
  const groups = [
    "Свои",
    "Кино",
    "За город",
    "Поездка",
    "Работа",
    "Учёба",
    "Теннис",
  ];
  const ids = [];
  for (const title of groups)
    ids.push((await owner.api("chat", { title, ids: [a.uid] })).id);
  const [my, cinema, out, trip, work] = ids;
  const folder = {
    id: crypto.randomUUID(),
    title: "Выходные",
    ids: [my, cinema, out, trip],
    color: "#51b4ff",
    sort: 2,
    hide: false,
  };
  await a.api("folder", { id: folder.id, action: "save", value: folder });
  await owner.send("Ждём всех к семи", my);
  desktop = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  phone = await webkit.launch();
  const pc = await login(desktop, a, false);
  const web = await login(phone, b, true);
  await top(web, "Свои");
  const mainRow = row(web, "Свои");
  for (const kind of ["touchend", "touchcancel", "touchmove"]) {
    const mark = "Проверка " + kind;
    await emit(mainRow, "touchstart");
    await owner.send(mark, my);
    await mainRow.getByText(mark, { exact: false }).waitFor({ timeout: 460 });
    await emit(mainRow, kind);
    await web.waitForTimeout(550);
    assert.equal(await dialog(web).count(), 0, "unexpected menu after " + kind);
  }
  console.log(
    "PASS WebKit press cancellation on release, scroll and touchcancel during live sync",
  );
  const posts = [
    "В субботу в восемь?",
    "Беру кофе",
    "Завтра пораньше",
    "План на неделю",
    "В среду в классе",
    "Корт забронирован",
  ];
  for (let i = 1; i < ids.length; i++) await owner.send(posts[i - 1], ids[i]);
  await top(web, "Теннис", "Учёба");
  await context(web, "Свои", "Закрепить чат", "hold");
  await top(pc, "Свои", "Теннис");
  await top(web, "Свои", "Теннис");
  await checkPin(pc, "Свои");
  assert(
    await mainRow.evaluate(
      (n) =>
        n.getBoundingClientRect().top >=
        n.closest(".list").getBoundingClientRect().top - 1,
    ),
  );
  await context(pc, "Кино", "Закрепить чат", "key");
  await top(web, "Кино", "Свои");
  await context(
    web,
    "Свои",
    "Поднять на первое место",
    "hold",
    "phone-pins-actions",
  );
  await top(web, "Свои", "Кино", "Теннис");
  await top(pc, "Свои", "Кино");
  const last = await owner.send("Воскресенье в пять", my);
  await owner.send("Открываем сезон", "general");
  await top(pc, "Свои", "Кино", "Общий");
  await top(web, "Свои", "Кино", "Общий");
  await checkPin(web, "Свои");
  await checkPin(web, "Кино");
  await shot(web, "phone-pins");
  await shot(pc, "desktop-pins");
  await web.reload();
  await top(web, "Свои", "Кино", "Общий");
  console.log(
    "PASS phone long press and desktop keyboard across linked devices, seven rooms, promotion, receipt and reload",
  );
  await button(pc, "Все").press("End");
  await top(pc, "Свои", "Кино", "За город", "Поездка");
  assert.equal(
    await button(pc, "Выходные").getAttribute("aria-pressed"),
    "true",
  );
  await button(pc, "Выходные").press("Home");
  await top(pc, "Свои", "Кино", "Общий");
  assert(
    await web.locator(".chatFolders button").evaluateAll((items) =>
      items.every((el) => {
        const box = el.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44;
      }),
    ),
  );
  await button(web, "Выходные").click();
  assert(
    await button(web, "Выходные").evaluate((el) => {
      const area = el.closest(".chips").getBoundingClientRect(),
        box = el.getBoundingClientRect();
      return box.right <= area.right + 1 && box.left >= area.left - 1;
    }),
  );
  await top(web, "Свои", "Кино", "За город", "Поездка");
  assert.equal(await row(web, "Работа").count(), 0);
  await a.api("ack", { room: my, seq: last.seq, read: true });
  await a.api("folder", {
    id: folder.id,
    action: "save",
    value: { ...folder, hide: true },
    base: folder,
  });
  await top(web, "Кино", "За город");
  await row(web, "Свои").waitFor({ state: "hidden" });
  await button(web, "Все").click();
  await top(web, "Свои", "Кино");
  await context(pc, "Свои", "В архив");
  await top(web, "Кино", "Общий");
  await row(web, "Свои").waitFor({ state: "hidden" });
  await button(web, "Архив").click();
  await top(web, "Свои");
  await checkPin(web, "Свои");
  await context(web, "Свои", "Вернуть в чаты", "hold");
  await button(web, "Из архива к чатам").click();
  await top(web, "Свои", "Кино");
  await top(pc, "Свои", "Кино");
  await row(pc, "Свои").click();
  await pc.locator(".compose textarea").waitFor();
  await pc.keyboard.press("Alt+ArrowDown");
  await row(pc, "Кино").and(pc.locator(".selected")).waitFor();
  await context(pc, "Кино", "Открепить чат");
  await checkPin(web, "Кино", false);
  await top(web, "Свои", "Общий");
  await owner.api("member", { room: my, id: a.uid, role: "remove" });
  await row(web, "Свои").waitFor({ state: "hidden" });
  await owner.api("member", { room: my, id: a.uid, role: "member" });
  await row(pc, "Свои").waitFor();
  await checkPin(pc, "Свои", false);
  await row(web, "Общий").click();
  const field = web.locator(".compose textarea");
  await field.fill("Пока только черновик");
  const send = button(web, "Отправить");
  await emit(send, "touchstart");
  await owner.send("Во время удержания");
  await web
    .locator("article")
    .filter({ hasText: "Во время удержания" })
    .last()
    .waitFor({ timeout: 470 });
  await emit(send, "touchend");
  await web.waitForTimeout(560);
  assert.equal(await dialog(web).count(), 0);
  await emit(send, "touchstart");
  await button(dialog(web), "Отправить без звука").waitFor();
  assert.equal(await emit(send, "touchend"), false);
  await web.keyboard.press("Escape");
  assert.equal(await field.inputValue(), "Пока только черновик");
  assert(
    !(await b.sync()).messages.some((m) => m.text === "Пока только черновик"),
  );
  const message = web
    .locator("article")
    .filter({ hasText: "Во время удержания" })
    .last();
  await emit(message, "touchstart");
  await owner.send("Пришло ещё одно");
  await web
    .locator("article")
    .filter({ hasText: "Пришло ещё одно" })
    .last()
    .waitFor({ timeout: 470 });
  await emit(message, "touchcancel");
  await web.waitForTimeout(560);
  assert.equal(await dialog(web).count(), 0);
  console.log(
    "PASS folder keyboard and mobile swipes, canceled holds on Send and message, no accidental delivery",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS folder sort and hidden reads, archive and return, shortcut order, unpin, membership cleanup",
  );
} finally {
  await desktop?.close();
  await phone?.close();
  await clean();
}
