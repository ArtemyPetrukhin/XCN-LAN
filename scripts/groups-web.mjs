import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, owner, Client, url } from "./fixture.mjs";
const exact = (p, name) => p.getByText(name, { exact: true });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const sheet = (p) => p.getByRole("dialog");
const action = (p, name) => button(sheet(p), name);
const row = (p, title) =>
  p.locator("aside .chat").filter({ has: exact(p, title) });
const nameField = (p) => p.getByLabel("Название группы", { exact: true });
const aboutField = (p) => p.getByLabel("Описание группы", { exact: true });
const input = async (p, text) => nameField(p).fill(text);
const errors = [];
const status = async (user, id) =>
  (await user.sync()).rooms.find((r) => r.id === id);
async function page(browser, user, mobile) {
  const p = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1120, height: 736 },
  });
  p.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = user.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  p.setDefaultTimeout(6800);
  await p.goto(url);
  await row(p, "Свои").waitFor();
  return p;
}
async function info(p, title) {
  await row(p, title).click({ button: "right" });
  await sheet(p).locator(".chatProfileHead h2").waitFor();
}
async function edit(p) {
  await action(p, "Изменить группу").click();
  await nameField(p).waitFor();
}
async function snap(p, name) {
  await p.waitForTimeout(210);
  const overflow = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".sheet,.groupEditor,.groupRoleActions,.groupTones,.groupSymbols,.chatProfileQuick,.chatProfileHead,.groupMember",
      ),
    ]
      .filter((n) => n.scrollWidth > n.clientWidth + 1)
      .map((n) => n.className),
  );
  assert.deepEqual(overflow, [], "layout overflow at " + name);
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
}
let chrome, safari;
try {
  await start();
  const a = await new Client().join("Ольга", "olga");
  const b = await new Client().join("Антон", "anton");
  const guest = await new Client().join("Михаил", "misha");
  const id = (await a.api("chat", { title: "Свои", ids: [b.uid, owner.uid] }))
    .id;
  await a.api("chat", { title: "За город", ids: [b.uid, owner.uid] });
  await b.send("В пятницу в семь?", id);
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  const mac = await page(chrome, a, false),
    phone = await page(safari, b, true);
  await info(phone, "Свои");
  assert.equal(await action(phone, "Изменить группу").count(), 0);
  await info(mac, "Свои");
  await action(mac, "Роль · Антон").click();
  await action(mac, "Назначить администратором").click();
  await action(phone, "Изменить группу").waitFor();
  await edit(phone);
  await input(phone, "а".repeat(65));
  assert(await action(phone, "Сохранить").isDisabled());
  await input(phone, "Кино по пятницам");
  await aboutField(phone).fill("Встречаемся в семь. Фильм выбираем вместе.");
  await action(phone, "Цвет · Сирень").click();
  await action(phone, "Символ · Кино").click();
  await sheet(phone).locator(".groupBadge[data-tone=violet]").waitFor();
  await snap(phone, "phone-group-editor");
  let failed = false;
  await phone.route("**/api/v1", async (route) => {
    if (!failed && route.request().postDataJSON()?.op === "groupProfile") {
      failed = true;
      await route.abort("failed");
    } else await route.continue();
  });
  await action(phone, "Сохранить").click();
  await sheet(phone).getByRole("alert").waitFor();
  assert.equal(await nameField(phone).inputValue(), "Кино по пятницам");
  await action(phone, "Сохранить").click();
  const first = "Кино по пятницам";
  await exact(sheet(mac), first).waitFor();
  await exact(sheet(phone), first).waitFor();
  await snap(phone, "phone-group-profile");
  assert.equal(await sheet(phone).evaluate((el) => el.scrollTop), 0);
  await snap(mac, "desktop-group-profile");
  assert.equal((await status(a, id)).groupVersion, 1);
  assert.equal((await status(b, id)).symbol, "🎬");
  assert(!(await status(guest, id)));
  console.log(
    "PASS mobile role grant, invalid title, badge preview, failed submit retains edits, retry and live desktop profile",
  );
  await edit(mac);
  await edit(phone);
  await input(mac, "Киноклуб");
  await action(mac, "Цвет · Небо").click();
  await action(mac, "Оставить буквы").click();
  await snap(mac, "desktop-group-editor");
  await input(phone, "Премьера");
  await action(mac, "Сохранить").click();
  await action(phone, "Загрузить изменения").waitFor();
  assert.equal(await nameField(phone).inputValue(), "Премьера");
  await action(phone, "Загрузить изменения").click();
  assert.equal(await nameField(phone).inputValue(), "Киноклуб");
  await input(phone, "Кино и попкорн");
  await action(phone, "Символ · Кино").click();
  await edit(mac);
  await input(mac, "Наш кинозал");
  await action(mac, "Сохранить").click();
  await action(phone, "Сохранить мой вариант").waitFor();
  await action(phone, "Сохранить мой вариант").scrollIntoViewIfNeeded();
  await snap(phone, "phone-group-conflict");
  await action(phone, "Сохранить мой вариант").click();
  const final = "Кино и попкорн";
  await exact(sheet(mac), final).waitFor();
  await exact(sheet(phone), final).waitFor();
  assert.equal((await status(a, id)).groupVersion, 4);
  await phone.reload();
  await row(phone, final).locator(".groupBadge[data-tone=sky]").waitFor();
  await snap(phone, "phone-group-list");
  console.log(
    "PASS stale editor keeps draft, reload other version or choose own, initials, exact revision and restart",
  );
  await info(phone, final);
  await edit(phone);
  await action(phone, "Коллаж участников").click();
  await aboutField(phone).fill("");
  await action(phone, "Сохранить").click();
  await sheet(mac).locator(".chatProfileHead .cluster").waitFor();
  assert.equal(await sheet(mac).locator(".chatAbout").count(), 0);
  await edit(phone);
  await input(phone, "Больше нет доступа");
  await action(mac, "Роль · Антон").click();
  await action(mac, "Снять права администратора").click();
  await sheet(phone)
    .getByText(/больше не администратор/)
    .waitFor();
  assert.equal(await action(phone, "Сохранить").count(), 0);
  await action(phone, "Готово").click();
  assert.equal(await action(phone, "Изменить группу").count(), 0);
  await action(mac, "Роль · Антон").click();
  await action(mac, "Удалить из группы…").click();
  await action(mac, "Отмена").click();
  assert((await status(b, id)).role === "member");
  await action(mac, "Удалить из группы…").click();
  await action(mac, "Удалить из группы").click();
  await row(phone, final).waitFor({ state: "hidden" });
  await sheet(phone).waitFor({ state: "hidden" });
  await action(mac, "Добавить участников").click();
  await exact(sheet(mac), "Антон").click();
  await row(phone, final).waitFor();
  await info(phone, "Общий");
  assert.equal(await action(phone, "Изменить группу").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS restore collage, revoked editor blocked, cancel and confirm removal, participant rejoin and general group",
  );
} finally {
  await chrome?.close();
  await safari?.close();
  await clean();
}
