import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, owner } from "./fixture.mjs";

const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const label = mobile ? "phone" : "desktop";
  const name = "marina_" + label;
  const main = await new Client().join("Марина", name);
  const second = new Client();
  second.headers["User-Agent"] =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";
  await second.join("", name, true, main);
  const third = await new Client().join("", name, true, main);
  await second.connect();
  const options = {
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1090, height: 714 },
  };
  const errors = [];
  const p = await browser.newPage(options);
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(6600);
  const [cookie, value] = main.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([
      { name: cookie, value, httpOnly: true, sameSite: "Strict", url },
    ]);
  const shot = async (id) => {
    await p.waitForTimeout(250);
    const overflow = await p.evaluate(
      () =>
        [...document.querySelectorAll(".deviceList,.deviceRow,.sheet")].some(
          (e) => e.scrollWidth > e.clientWidth + 1,
        ) || document.documentElement.scrollWidth > innerWidth,
    );
    assert(!overflow, "device row or panel clipped");
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + label + "-devices-" + id + ".png",
      });
  };
  try {
    const open = async () => {
      await p.goto(url);
      await p.locator("nav").getByText("Настройки", { exact: true }).click();
      await p.getByText("Устройства", { exact: true }).click();
      await p.locator(".deviceList").waitFor();
    };
    await open();
    const rows = p.locator(".deviceRow");
    const phone = rows.filter({ hasText: "Safari · iPhone" });
    await phone.getByText("В сети", { exact: true }).waitFor();
    assert.equal(await rows.count(), 3);
    assert(
      await p.locator(".deviceList button").evaluateAll(
        (items) =>
          items.length > 4 &&
          items.every((item) => {
            const box = item.getBoundingClientRect();
            return box.width >= 44 && box.height >= 44;
          }),
      ),
      "all device actions need a 44pt hit target",
    );
    await shot("main");
    const modal = p.getByRole("dialog");
    await phone.getByRole("button", { name: /Изменить название/ }).click();
    const field = modal.getByRole("textbox");
    await field.fill("Телефон для поездок");
    await shot("name");
    await btn(modal, "Сохранить").click();
    await phone.getByText("Телефон для поездок", { exact: true }).waitFor();
    await phone.getByRole("button", { name: /Изменить название/ }).click();
    await field.fill("Л".repeat(41));
    assert(await btn(modal, "Сохранить").isDisabled());
    await field.fill("Черновик");
    await second.api("deviceName", { id: second.device, name: "Мой телефон" });
    await modal.getByText(/Название изменилось/).waitFor();
    await btn(modal, "Готово").click();
    await phone.getByText("Мой телефон", { exact: true }).waitFor();
    await phone.getByRole("button", { name: /Изменить название/ }).click();
    await btn(modal, "Убрать подпись").click();
    await phone
      .getByText("Мой телефон", { exact: true })
      .waitFor({ state: "hidden" });
    await phone.getByRole("button", { name: /Изменить название/ }).click();
    await field.fill("Телефон для поездок");
    await btn(modal, "Сохранить").click();
    await phone.getByText("Телефон для поездок", { exact: true }).waitFor();
    assert.equal((await second.sync()).devices[0].alias, "Телефон для поездок");
    await open();
    await phone.getByText("Телефон для поездок", { exact: true }).waitFor();
    await main.api("prefs", { key: "theme", value: 0 });
    await p.locator("html[data-theme=light]").waitFor();
    await shot("light");
    await phone.getByRole("button", { name: /Отключить/ }).click();
    assert((await modal.innerText()).includes("Телефон для поездок"));
    await p.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await second.sync();
    await btn(p, "Завершить другие сеансы").click();
    await shot("confirm");
    const fourth = await new Client().join("", name, true, main);
    await btn(modal, "Отключить").click();
    await p.getByText(/Список устройств изменился/).waitFor();
    assert.equal((await main.sync()).devices.length, 4);
    await btn(p, "Завершить другие сеансы").click();
    await btn(modal, "Отключить").click();
    await phone.waitFor({ state: "hidden" });
    assert.equal(await rows.count(), 1);
    assert.equal((await main.sync()).devices.length, 1);
    for (const session of [second, third, fourth])
      await session.api("sync", {}, 401);
    const issue = btn(p, "Получить код восстановления");
    const secret = p.locator(".recoveryReceipt code");
    await issue.click();
    await btn(modal, "Отмена").click();
    assert.equal(await secret.count(), 0);
    await issue.click();
    await btn(modal, "Создать код").click();
    await secret.waitFor();
    assert((await secret.innerText()).trim().length >= 16);
    await btn(p, "Скрыть код").click();
    await secret.waitFor({ state: "hidden" });
    await btn(p, "Подключить устройство").click();
    await p.locator(".invitation .qr").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      label,
      "device presence, rename and restart, cancel, concurrent link, bulk disconnect and QR",
    );
  } finally {
    second.ws.close();
    await p.close();
  }
}
async function organizer(browser) {
  const admin = await new Client().join("", "vera", true, owner);
  const members = [];
  for (let i = 0; i < 5; i++) {
    members.push(
      await new Client().join(
        ["Алина", "Борис", "Влад", "Геннадий", "Денис"][i],
        "visitor_" + i,
      ),
    );
  }
  const target = members[2];
  await target.api("deviceName", {
    id: target.device,
    name: "Личная подпись Влада",
  });
  const p = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 320, height: 568 },
  });
  p.setDefaultTimeout(6600);
  try {
    const [name, value] = admin.headers.Cookie.split("=");
    await p
      .context()
      .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
    await p.goto(url);
    await p.locator("nav").getByText("Настройки", { exact: true }).click();
    await p.getByText("Устройства", { exact: true }).click();
    const search = p.getByRole("searchbox", {
      name: "Найти устройство участника",
    });
    await search.waitFor();
    assert.equal(await btn(p, "Завершить другие сеансы").count(), 0);
    assert.equal(await btn(p, "Получить код восстановления").count(), 0);
    const devices = p.locator(".deviceList");
    assert(!(await devices.innerText()).includes("Личная подпись Влада"));
    assert.equal(
      await devices.getByRole("button", { name: /Изменить название/ }).count(),
      1,
    );
    await search.fill("@visitor_2");
    const match = devices.locator("section .deviceRow");
    assert.equal(await match.count(), 1);
    await match.scrollIntoViewIfNeeded();
    assert.match(await match.innerText(), /Влад · @visitor_2/);
    assert.equal(await match.locator(".deviceMeta .connected").count(), 0);
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/phone-devices-organizer.png",
      });
    await match.getByRole("button", { name: /Отключить/ }).click();
    const dialog = p.getByRole("dialog");
    assert.match(await dialog.innerText(), /Влад/);
    await btn(dialog, "Отключить").click();
    await match.waitFor({ state: "hidden" });
    await target.api("sync", {}, 401);
    await search.fill("");
    for (const member of members) if (member !== target) await member.sync();
    await owner.sync();
    await admin.sync();
    console.log(
      "PASS organizer filters by nickname, cannot see aliases or rename participants, revokes one session only",
    );
  } finally {
    await p.close();
  }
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
      if (mobile) await organizer(browser);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
