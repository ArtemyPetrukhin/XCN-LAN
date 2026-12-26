import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, node } from "./fixture.mjs";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const general = (p) =>
  p.locator("aside .chat").getByText("Общий", { exact: true });
async function openGeneral(p) {
  await general(p).waitFor();
  await general(p).click();
  await p.locator(".compose textarea").waitFor();
}
async function run(browser, mobile) {
  const device = mobile ? "mobile" : "desktop";
  const options = {
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1200, height: 790 },
  };
  const errors = [];
  async function create() {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(6800);
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  }
  const nick = "sonya_" + device;
  const me = await new Client().join("Софья", nick);
  const p = await create();
  await p.context().addCookies([
    {
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
      url,
    },
  ]);
  await p.addInitScript(() => {
    // A regular reconnect also checks /health. Keep it offline while we
    // independently exercise the credential-free invitation probe.
    const request = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (
        window.checking &&
        input === "/health" &&
        !(
          init?.credentials === "omit" &&
          init.redirect === "error" &&
          init.cache === "no-store"
        )
      )
        return Promise.reject(new TypeError("reconnecting"));
      if (window.checking && input === "/health") {
        return request(input, init).then((response) =>
          window.wrongServer
            ? new Response(JSON.stringify({ node: "other", version: 1 }))
            : response,
        );
      }
      return request(input, init);
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (v) => {
          window.copied = v;
        },
      },
    });
  });
  const snap = (name) =>
    p.screenshot({
      path: process.env.SHOTS + "/" + device + "-" + name + ".png",
    });
  await p.goto(url);
  await openGeneral(p);
  await button(p, "О чате").click();
  await p.getByText("Пригласить в пространство", { exact: true }).click();
  const modal = p.locator(".invitation");
  const code = modal.locator("code");
  const qr = modal.locator(".qr");
  const copy = button(modal, "Копировать ссылку");
  await qr.waitFor();
  assert.equal(await code.textContent(), url + "/");
  await button(modal, "Моё устройство").click();
  const link = url + "/#link";
  assert.equal(await code.textContent(), link);
  await p.waitForTimeout(300);
  await snap("invitation");
  assert(
    await modal.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      return (
        left >= 0 &&
        right <= window.innerWidth + 1 &&
        el.scrollWidth <= el.clientWidth + 1
      );
    }),
    "Контент вышел за края приглашения",
  );
  async function checkLandscape(name) {
    if (!mobile) return;
    await p.setViewportSize({ width: 568, height: 320 });
    await p.waitForTimeout(240);
    await snap(name + "-landscape");
    const size = await modal.evaluate((el) => {
      const panel = el.closest(".sheet");
      return {
        dx: panel.scrollWidth - panel.clientWidth,
        dy: panel.scrollHeight - panel.clientHeight,
      };
    });
    assert(
      size.dx <= 1 && size.dy <= 1,
      "Прокрутка окна " + name + " " + JSON.stringify(size),
    );
    await p.setViewportSize(options.viewport);
    await p.waitForTimeout(160);
  }
  await checkLandscape("invitation");
  const include = modal.getByRole("checkbox", {
    name: "Добавить @" + nick + " в QR и ссылку",
  });
  assert(!(await include.isChecked()));
  const plainQR = await qr.innerHTML();
  const personal = link + "/" + nick;
  await include.check();
  assert.notEqual(await qr.innerHTML(), plainQR);
  assert.equal(await code.textContent(), personal);
  await copy.click();
  assert.equal(await p.evaluate(() => window.copied), personal);
  await copy.getByText("Ссылка скопирована").waitFor();
  assert.equal(await p.locator(".tip").count(), 0);
  await snap("personal-link");
  await checkLandscape("personal-link");
  await button(modal, "Новый участник").click();
  assert.equal(await code.textContent(), url + "/");
  assert.equal(await modal.getByRole("checkbox").count(), 0);
  await button(modal, "Моё устройство").click();
  assert(!(await include.isChecked()));
  assert.equal(await qr.innerHTML(), plainQR);
  await copy.click();
  assert.equal(await p.evaluate(() => window.copied), link);
  const probes = [];
  const watch = (req) => {
    if (req.url() === url + "/health") probes.push(req.allHeaders());
  };
  p.on("request", watch);
  await p.evaluate(() => {
    window.checking = true;
    window.dispatchEvent(new Event("offline"));
  });
  await modal.getByText(/Ссылка работает/).waitFor();
  await qr.waitFor();
  await p.evaluate(() => {
    window.wrongServer = true;
  });
  await modal
    .getByText(/Не удалось проверить адрес/)
    .waitFor({ timeout: 9500 });

  assert.equal(await qr.count(), 0);
  assert.equal(await copy.count(), 0);
  assert.equal(await code.count(), 0);
  await p.evaluate(() => {
    window.wrongServer = false;
  });
  await button(modal, "Проверить ещё раз").click();
  await qr.waitFor();
  p.off("request", watch);
  assert(probes.length >= 3);
  for (const headers of await Promise.all(probes)) {
    assert(
      !headers.cookie && !headers.authorization,
      "session headers in health probe",
    );
  }
  await p.evaluate(() => {
    window.checking = false;
    window.dispatchEvent(new Event("online"));
  });
  await p.locator(".connectionBar").waitFor({ state: "hidden" });
  await modal.locator(".invitationStatus").waitFor({ state: "hidden" });
  assert.equal(await code.textContent(), link);
  console.log(
    "PASS",
    device,
    "QR with socket down, public health probe, wrong server blocked and retry",
  );
  await p.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  await p.reload();
  await p.locator("nav").getByText("Настройки", { exact: true }).click();
  await p.getByText("Устройства", { exact: true }).click();
  await p.getByText("Подключить устройство", { exact: true }).click();
  await qr.waitFor();
  assert.equal(await code.textContent(), link);
  const another = await create();
  let joins = 0;
  another.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/v1") &&
      request.postDataJSON()?.op === "join"
    )
      joins++;
  });
  await another.goto(link);
  const nickField = another.getByPlaceholder("Ник", { exact: true });
  await nickField.waitFor();
  assert.equal(
    await another.getByPlaceholder("Имя", { exact: true }).count(),
    0,
  );
  assert.equal(await nickField.inputValue(), "");
  const hint = "Соня_2";
  await another.goto(link + "/" + encodeURIComponent(hint));
  await another.getByText(/Проверьте ник из ссылки/).waitFor();
  assert.equal(await nickField.inputValue(), hint);
  await button(another, "Новый участник").click();
  assert.equal(await nickField.inputValue(), "");
  await button(another, "У меня есть профиль").click();
  assert.equal(await nickField.inputValue(), hint);
  await nickField.fill("Ручной_ник");
  await another.goto(personal);
  assert.equal(await nickField.inputValue(), "Ручной_ник");
  await another.reload();
  await nickField.waitFor();
  assert.equal(await nickField.inputValue(), nick);
  await another.screenshot({
    path: process.env.SHOTS + "/" + device + "-nick-filled.png",
  });
  assert.equal(joins, 0);
  const invalid = await create();
  for (const value of ["%E0%A4", "abc%2F123", "abc%0A", "a", "a".repeat(33)]) {
    await invalid.goto(link + "/" + value);
    await invalid.getByPlaceholder("Имя", { exact: true }).waitFor();
    assert.equal(
      await invalid.getByPlaceholder("Ник", { exact: true }).inputValue(),
      "",
    );
  }
  await invalid.close();
  console.log(
    "PASS",
    device,
    "personal invitation opt-in, editable Cyrillic, invalid fragments and no implicit join",
  );
  async function request() {
    if (joins) await nickField.fill(nick);
    await button(another, "Запросить привязку").click();
    const challenge = another.locator(".login .code");
    await challenge.waitFor();
    await modal.locator(".inviteCode").waitFor();
    const shown = await challenge.textContent();
    assert(shown && shown.length >= 5);
    assert.equal(await modal.locator(".inviteCode").textContent(), shown);
    assert.equal(await qr.count(), 0);
  }
  const count = (await me.sync()).devices.length;
  await request();
  await p.waitForTimeout(260);
  await snap("confirm-device");
  await checkLandscape("confirm-device");
  await button(modal, "Отклонить запрос").click();
  await modal.getByText("Запрос отклонён", { exact: true }).waitFor();
  await nickField.waitFor();
  assert.equal((await me.sync()).devices.length, count);
  await button(modal, "Вернуться к подключению").click();
  await qr.waitFor();
  await request();
  await button(modal, "Подтвердить привязку").click();
  await modal.getByText("Привязка подтверждена", { exact: true }).waitFor();
  await openGeneral(another);
  assert.equal(new URL(another.url()).hash, "");
  assert.equal((await me.sync()).devices.length, count + 1);
  const beforeNavigation = joins;
  await another.locator(".compose textarea").fill("Дописать после обеда");
  await another.goto(link + "/other_account");
  await another
    .locator(".tip")
    .getByText("Здесь уже открыт профиль @" + nick + ". Профиль не изменён.")
    .waitFor();
  assert.equal(new URL(another.url()).hash, "");
  assert.equal(joins, beforeNavigation);
  assert.equal(
    await another.locator(".compose textarea").inputValue(),
    "Дописать после обеда",
  );
  console.log(
    "PASS",
    device,
    "another profile link leaves the signed-in device, chat and draft unchanged",
  );
  const text = "С нового устройства " + device;
  await another.locator(".compose textarea").fill(text);
  await button(another, "Отправить").click();
  await another
    .locator("article .body")
    .getByText(text, { exact: true })
    .waitFor();
  await p.reload();
  await openGeneral(p);
  await p.locator("article .body").getByText(text, { exact: true }).waitFor();
  const session = await another.evaluate(
    async (node) =>
      await (
        await fetch("/api/v1", {
          method: "POST",
          headers: { "X-XCN": node, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "sync" }),
        })
      ).json(),
    node,
  );
  assert.equal(session.me, me.uid);
  assert.notEqual(session.device, me.device);
  // A second request must not reuse the approval target if the first is
  // dismissed on another device while the user is checking the codes.
  const before = await new Client().api("join", { nick, link: true });
  const notice = p.locator(".linkNotice");
  await notice.waitFor();
  assert(!(await notice.innerText()).includes(before.code));
  assert.equal(await button(notice, "Принять").count(), 0);
  await button(notice, "Сверить код").click();
  await modal.locator(".inviteCode").waitFor();
  assert.equal(await modal.locator(".inviteCode").textContent(), before.code);
  const next = await new Client().api("join", { nick, link: true });
  const pending = (await me.sync()).tickets;
  assert.equal(pending.length, 2);
  await another.evaluate(
    async ({ node, id }) => {
      const r = await fetch("/api/v1", {
        method: "POST",
        headers: { "X-XCN": node, "Content-Type": "application/json" },
        body: JSON.stringify({ op: "deny", id }),
      });
      if (!r.ok) throw Error("deny " + r.status);
    },
    { node, id: pending[0].id },
  );
  await modal.getByText("Запрос больше не активен", { exact: true }).waitFor();
  assert.equal(await modal.locator(".inviteCode").count(), 0);
  assert.equal(await button(modal, "Подтвердить привязку").count(), 0);
  await button(modal, "Показать следующий запрос").click();
  assert.equal(await modal.locator(".inviteCode").textContent(), next.code);
  await button(modal, "Отклонить запрос").click();
  await modal.getByText("Запрос отклонён", { exact: true }).waitFor();
  assert.equal((await me.sync()).tickets.length, 0);
  console.log(
    "PASS",
    device,
    "external denial cannot silently replace the code or approval target",
  );
  if (mobile) {
    // Reload as a WebSocket invalidation is due. WebKit used to start
    // reading /api/v1 and /health after the document stopped accepting fetch.
    await p.reload();
    for (let index = 0; index < 6; index++) {
      await p.locator("nav").getByText("Настройки", { exact: true }).click();
      await p.getByText("Устройства", { exact: true }).click();
      await p.getByText("Подключить устройство", { exact: true }).click();
      await qr.waitFor();
      const sending = me.send("Заметка " + index, me.uid);
      await p.waitForTimeout(26 + index * 2);
      await p.reload();
      await sending;
    }
    await openGeneral(p);
    console.log("PASS WebKit reload while a chat update is pending");
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    device,
    "#link opens nickname only, rejected and approved with matching codes, same user and separate active sessions",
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
} finally {
  await clean();
}
