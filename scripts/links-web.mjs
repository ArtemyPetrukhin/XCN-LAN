import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { owner, start, clean, Client, url, node } from "./fixture.mjs";

const errors = [];
const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
const row = (p, title) =>
  p.locator("aside .chat").filter({ has: p.getByText(title, { exact: true }) });
const selected = (p, seq) => p.locator("#m" + seq + "[aria-current=true]");
const input = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const alert = (p) => p.locator(".messageLinkNotice");
const jump = (p) => p.locator(".jumpHeader");
const ref = (seq) => url + "/#m/" + node + "/" + seq;
const requests = [];
async function page(browser, user, mobile) {
  const p = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1180, height: 712 },
  });
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (
      r.url().endsWith("/api/v1") &&
      r.method() === "POST" &&
      r.postDataJSON().op === "locate"
    )
      requests.push({ page: p, op: r.postDataJSON() });
    if (r.url().startsWith("http") && !r.url().startsWith(url + "/"))
      errors.push("unexpected outbound request");
  });
  if (user) {
    const [name, value] = user.headers.Cookie.split("=");
    await p
      .context()
      .addCookies([{ url, name, value, httpOnly: true, sameSite: "Strict" }]);
  }
  // Exercise writeText and the plain HTTP fallback without using the user's clipboard.
  await p.addInitScript((mobile) => {
    Object.defineProperty(navigator, "clipboard", {
      value: mobile
        ? undefined
        : {
            writeText: async (text) => {
              window.copied = text;
            },
          },
      configurable: true,
    });
    const exec = document.execCommand.bind(document);
    document.execCommand = (cmd, ...args) => {
      if (cmd === "copy") {
        window.copied = document.activeElement.value;
        return true;
      }
      return exec(cmd, ...args);
    };
  }, mobile);
  p.setDefaultTimeout(6100);
  return p;
}
async function snap(p, name) {
  await p.waitForTimeout(170);
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
  const broken = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        ".sheet,.messageReference,.messageLinkNotice,.jumpHeader,.messages",
      ),
    )
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className),
  );
  assert.deepEqual(broken, [], name);
}
async function menu(p, seq) {
  const entry = p.locator("#m" + seq);
  await entry.focus();
  await p.keyboard.press("Shift+F10");
  await p.getByRole("dialog").waitFor();
}
let chrome, safari;
try {
  await start();
  const a = await new Client().join("Аня", "anya");
  const b = await new Client().join("Боря", "borya");
  const c = await new Client().join("Рита", "rita");
  const group = (
    await owner.api("chat", { title: "Сценарий", ids: [a.uid, b.uid] })
  ).id;
  const main = await owner.send("Пятница, 19:30. Третий зал.", group);
  const reply = await a.send("Захвачу прожектор", group, { thread: main.seq });
  const threadURL = ref(reply.seq);
  const postURL = ref(main.seq);
  const saved = await a.send("Личная заметка", a.uid);
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  const desk = await page(chrome, a, false),
    phone = await page(safari, b, true);
  await desk.goto(url);
  await row(desk, "Сценарий").click();
  await menu(desk, main.seq);
  await snap(desk, "desktop-link-actions");
  await btn(desk.getByRole("dialog"), "Скопировать ссылку").click();
  await desk.waitForFunction(() => !!window.copied);
  assert.equal(await desk.evaluate(() => window.copied), postURL);
  assert(!postURL.includes(group));
  await desk.locator("nav").getByText("Избранное", { exact: true }).click();
  await menu(desk, saved.seq);
  assert.equal(
    await btn(desk.getByRole("dialog"), "Скопировать ссылку").count(),
    0,
  );
  await desk.keyboard.press("Escape");
  await phone.goto(threadURL);
  await selected(phone, reply.seq).waitFor();
  assert.equal(new URL(phone.url()).hash, "");
  assert.deepEqual(
    requests.filter((v) => v.page === phone).map((x) => x.op),
    [{ op: "locate", seq: reply.seq }],
  );
  await snap(phone, "phone-link-thread");
  await menu(phone, reply.seq);
  await btn(phone.getByRole("dialog"), "Скопировать ссылку").click();
  assert.equal(await phone.evaluate(() => window.copied), threadURL);
  await btn(jump(phone), "К чату").click();
  await input(phone).fill("Проверю адрес");
  await phone.reload();
  await row(phone, "Сценарий").click();
  assert.equal(await input(phone).inputValue(), "Проверю адрес");
  console.log(
    "PASS copy in desktop and HTTP WebKit, no private note links, cold start into exact comment without replay",
  );
  const guest = await page(safari, null, true);
  await guest.goto(postURL);
  await btn(guest, "Запросить привязку").waitFor();
  await snap(guest, "phone-link-entrance");
  const fits = () =>
    guest
      .locator(".login")
      .evaluate(
        (el) =>
          el.scrollHeight <= el.clientHeight + 1 &&
          el.scrollWidth <= el.clientWidth,
      );
  assert(await fits(), "entry actions fit the smallest supported phone");
  await btn(guest, "У меня есть сохранённый код").click();
  await guest.getByPlaceholder("Код восстановления", { exact: true }).waitFor();
  assert(await fits());
  await snap(guest, "phone-link-recovery");
  await btn(guest, "Новый участник").click();
  assert(await fits());
  await btn(guest, "У меня есть профиль").click();
  await guest.setViewportSize({ width: 320, height: 298 });
  await snap(guest, "phone-link-keyboard");
  const box = await btn(guest, "Запросить привязку").boundingBox();
  assert(
    box && box.y > 0 && box.y + box.height <= 298,
    "primary action above keyboard",
  );
  await guest.setViewportSize({ width: 320, height: 568 });
  assert.equal(requests.filter((r) => r.page === guest).length, 0);
  assert(!(await guest.locator("body").innerText()).includes("Третий зал"));
  await guest.getByPlaceholder("Ник", { exact: true }).fill("borya");
  await btn(guest, "Запросить привязку").click();
  const challenge = await guest.locator(".login .code").textContent();
  const ticket = (await b.sync()).tickets.find((t) => t.code === challenge);
  assert(ticket);
  await b.api("approve", { id: ticket.id });
  await selected(guest, main.seq).waitFor();
  assert.equal(new URL(guest.url()).hash, "");
  await guest.close();
  console.log(
    "PASS logged-out URL discloses no text, normal link approval before navigation",
  );
  const denied = await page(chrome, c, false);
  await denied.goto(postURL);
  await alert(denied)
    .getByText(/Сообщение недоступно/)
    .waitFor();
  assert(!(await denied.locator("body").innerText()).includes("Сценарий"));
  await snap(denied, "desktop-link-denied");
  await btn(alert(denied), "Закрыть сообщение о ссылке").click();
  await denied.goto(url + "/#m/" + crypto.randomUUID() + "/1");
  await denied.getByText("Это ссылка на другое пространство ХСН").waitFor();
  await denied.goto(url + "/#m/" + node + "/1e2");
  await denied.getByText("Проверьте ссылку на сообщение").waitFor();
  assert.equal(requests.filter((r) => r.page === denied).length, 1);
  await denied.close();
  console.log("PASS unrelated profile, different workspace and malformed URL");
  const card = await owner.send(threadURL);
  await row(phone, "Общий")
    .filter({ hasText: "Ссылка на сообщение" })
    .waitFor({ state: "attached" });
  const inline = await owner.send("Посмотрите здесь (" + postURL + ").");
  const outside = await owner.send("https://example.org/path#m/" + node + "/2");
  await btn(phone, "Назад").click();
  await row(phone, "Общий").click();
  await input(phone).fill("Пока оставлю в черновиках");
  const link = phone.locator("#m" + card.seq + " .messageReference");
  await link.waitFor();
  assert.equal(
    await phone.locator("#m" + outside.seq + " a").getAttribute("target"),
    "_blank",
  );
  await snap(phone, "phone-link-card");
  await link.click();
  await selected(phone, reply.seq).waitFor();
  await phone.goBack();
  await input(phone).waitFor();
  assert.equal(await input(phone).inputValue(), "Проверю адрес");
  await btn(phone, "Назад").click();
  await row(phone, "Общий").click();
  assert.equal(await input(phone).inputValue(), "Пока оставлю в черновиках");
  let retry = 0,
    delay = false,
    release,
    started;
  let waiting = new Promise((resolve) => {
    started = resolve;
  });
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await phone.route("**/api/v1", async (route) => {
    if (route.request().postDataJSON().op !== "locate") return route.continue();
    if (retry++ === 0) return route.abort("failed");
    if (delay) {
      started();
      await held;
    }
    await route.continue().catch(() => {});
  });
  const embedded = phone.locator("#m" + inline.seq + " a");
  assert.equal(await embedded.getAttribute("href"), postURL);
  assert(
    (await phone.locator("#m" + inline.seq + " .body").innerText()).endsWith(
      ").",
    ),
  );
  await embedded.click();
  await btn(alert(phone), "Повторить").waitFor();
  await snap(phone, "phone-link-retry");
  await btn(alert(phone), "Повторить").click();
  await selected(phone, main.seq).waitFor();
  await btn(jump(phone), "К чату").click();
  await btn(phone, "Назад").click();
  await row(phone, "Общий").click();
  delay = true;
  await link.click();
  await waiting;
  await btn(alert(phone), "Отменить переход").waitFor();
  await btn(phone, "Назад").click();
  release();
  await phone.waitForTimeout(260);
  await row(phone, "Общий").waitFor();
  assert.equal(await jump(phone).count(), 0);
  delay = false;
  await row(phone, "Общий").click();
  await owner.api("delete", { room: group, seq: main.seq });
  await embedded.click();
  await alert(phone).getByText("Сообщение удалено", { exact: true }).waitFor();
  await btn(alert(phone), "Закрыть сообщение о ссылке").click();
  await link.click();
  await selected(phone, reply.seq).waitFor();
  await owner.api("member", { room: group, id: b.uid, role: "remove" });
  await row(phone, "Общий").waitFor();
  assert.equal(await selected(phone, reply.seq).count(), 0);
  await row(phone, "Общий").click();
  await link.click();
  await alert(phone)
    .getByText(/Сообщение недоступно/)
    .waitFor();
  assert.equal(await input(phone).inputValue(), "Пока оставлю в черновиках");
  assert.deepEqual(errors, []);
  console.log(
    "PASS internal and inline links, external links unchanged, retry, late reply, two drafts, deleted target, linked comment and access loss",
  );
} finally {
  await chrome?.close();
  await safari?.close();
  await clean();
}
