import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { start, clean, Client, node, url, owner } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const entry = (p, name) =>
  p.locator(".row.folder").filter({ has: p.getByText(name, { exact: true }) });
const field = (p) => p.locator(".detail input[aria-label='Название папки']");
const save = (p) => button(p, "Сохранить");
const exact = (p, name) => p.getByText(name, { exact: true });
async function login(browser, mobile, user) {
  const page = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1040, height: 710 },
  });
  await page.context().addCookies([
    {
      name: "xcn_" + node,
      value: user.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
      url,
    },
  ]);
  page.setDefaultTimeout(5300);
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.failures = failures;
  await page.goto(url);
  try {
    await exact(page, "Общий").first().waitFor({ timeout: 3000 });
  } catch (e) {
    throw Error(
      "Не открылся список чатов · " +
        (failures.join(" · ") ||
          (await page.locator("body").innerText()).slice(0, 90)),
    );
  }
  await page.locator("nav").getByText("Папки", { exact: true }).click();
  return page;
}
const edit = async (p, name) => {
  await entry(p, name).locator("button").first().click();
  await field(p).waitFor();
};
const photo = async (p, name) => {
  await p.waitForTimeout(180);
  const overflow = await p
    .locator(".detail,.row.folder,.folderSummary,.folderNotice")
    .evaluateAll((els) =>
      els
        .filter(
          (e) =>
            e.scrollWidth > e.clientWidth + 2 ||
            e.getBoundingClientRect().right > innerWidth + 1,
        )
        .map((e) => e.className),
    );
  assert.deepEqual(overflow, []);
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
};
let desktop, mobile;
try {
  await start();
  const user = await new Client().join("Антон", "anton");
  const other = await new Client().join("", "anton", true, user);
  await user.api("prefs", { key: "folders", value: [] });
  for (const title of ["Съёмки", "Прокат", "Дизайн", "Квартира", "Прогулки"])
    await owner.api("chat", { title, ids: [user.uid] });
  desktop = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  const a = await login(desktop, false, user);
  mobile = await webkit.launch();
  const b = await login(mobile, true, other);
  for (const page of [a, b]) await entry(page, "Все").waitFor();
  console.log("PASS empty legacy folders keep both chat lists usable");
  const chats = async () => (await user.sync()).settings.folders;
  const closed = async (p) => field(p).waitFor({ state: "detached" });
  await edit(a, "Работа");
  await edit(b, "Семья");
  await field(a).fill("Проекты");
  await field(b).fill("Близкие");
  await button(b, "Серый").click();
  assert.equal(await button(b, "Серый").getAttribute("aria-pressed"), "true");
  await a.getByRole("checkbox", { name: "Съёмки", exact: true }).check();
  await b.getByRole("checkbox", { name: "Квартира", exact: true }).check();
  await b.getByRole("searchbox").fill("квар");
  await button(b, "Выбранные").click();
  assert.equal(await b.locator(".folderMembers .row").count(), 1);
  await photo(a, "desktop-folder-editor");
  await photo(b, "mobile-folder-editor");
  await Promise.all([save(a).click(), save(b).click()]);
  await Promise.all([closed(a), closed(b)]);
  assert.equal((await chats()).find((x) => x.id === "family").color, "#ababba");
  assert.deepEqual(
    (await chats()).map((x) => x.title),
    ["Все", "Личные", "Проекты", "Близкие"],
  );
  for (const p of [a, b]) {
    await entry(p, "Проекты").waitFor();
    await entry(p, "Близкие").waitFor();
    await edit(p, "Проекты");
  }
  console.log(
    "PASS search, selected only, two independent folder changes from linked desktop and phone",
  );
  await field(a).fill("Производство");
  await field(b).fill("Мой монтаж");
  await save(a).click();
  await closed(a);
  await button(b, "Сохранить как новую").waitFor();
  assert.equal(await field(b).inputValue(), "Мой монтаж");
  assert(await save(b).isDisabled());
  await photo(b, "mobile-folder-conflict");
  await button(b, "Сохранить как новую").click();
  await closed(b);
  await entry(a, "Мой монтаж").waitFor();
  assert.equal((await chats()).length, 5);
  assert.equal(
    (await chats()).find((x) => x.id === "work").title,
    "Производство",
  );
  await edit(a, "Мой монтаж");
  await edit(b, "Мой монтаж");
  await field(a).fill("Только в браузере");
  await field(b).fill("Монтаж");
  await save(b).click();
  await closed(b);
  await button(a, "Загрузить изменения").click();
  assert.equal(await field(a).inputValue(), "Монтаж");
  await edit(b, "Монтаж");
  await button(b, "Удалить папку").click();
  await button(b, "Удалить").click();
  await closed(b);
  await a.getByText("Папку удалили на другом устройстве").waitFor();
  assert.equal(await field(a).inputValue(), "Монтаж");
  await button(a, "Назад").click();
  await closed(a);
  assert.equal((await chats()).length, 4);
  console.log(
    "PASS conflicting edit, keep a copy, load current and delete on a linked device",
  );
  await button(b, "Поднять выше · Близкие").click();
  await a.waitForFunction(() =>
    document
      .querySelectorAll(".row.folder")[2]
      ?.textContent.includes("Близкие"),
  );
  assert.deepEqual(
    (await chats()).map((x) => x.id),
    ["all", "private", "family", "work"],
  );
  await photo(b, "mobile-folder-order");
  await exact(a, "Создать папку").click();
  await field(a).fill("Архив");
  await a.getByRole("checkbox", { name: "Общий", exact: true }).check();
  await a.route("**/api/v1", (route) =>
    route.request().postDataJSON()?.op === "folder"
      ? route.fulfill({
          status: 503,
          json: { error: "Не удалось записать папку" },
        })
      : route.continue(),
  );
  await save(a).click();
  await a
    .locator(".folderNotice")
    .filter({ hasText: "Не удалось записать папку" })
    .waitFor();
  assert.equal(await field(a).inputValue(), "Архив");
  assert(
    await a.getByRole("checkbox", { name: "Общий", exact: true }).isChecked(),
  );
  assert(!(await chats()).some((x) => x.title === "Архив"));
  await a.unroute("**/api/v1");
  await save(a).click();
  await closed(a);
  await entry(b, "Архив").waitFor();
  await b.locator("nav").getByText("Чаты", { exact: true }).click();
  await button(b, "Архив").click();
  await b.locator("aside .chat").getByText("Общий", { exact: true }).waitFor();
  assert.equal(await b.locator("aside .chat").count(), 1);
  const saved = (await chats()).find((x) => x.title === "Архив");
  await a.locator("nav").getByText("Чаты", { exact: true }).click();
  await a.locator(".chips").getByText("Архив", { exact: true }).click();
  const selected = a
    .locator("aside .chat.selected")
    .filter({ hasText: "Общий" });
  await a.locator("aside .chat").getByText("Общий", { exact: true }).click();
  await selected.waitFor();
  await a.keyboard.press("Alt+ArrowDown");
  await a.waitForTimeout(200);
  assert(await selected.isVisible(), "shortcut must stay in the active folder");
  await a.keyboard.press("Alt+ArrowUp");
  await a.waitForTimeout(150);
  assert(await selected.isVisible());
  console.log("PASS keyboard shortcuts follow the active folder");
  await user.api("folder", { action: "remove", id: saved.id, base: saved });
  await b
    .locator("aside .chat")
    .getByText("Квартира", { exact: true })
    .waitFor();
  assert.equal(await button(b, "Все").getAttribute("aria-pressed"), "true");
  console.log(
    "PASS order, failed save retains draft and rooms, retry, deleted filter falls back to all",
  );
  assert.deepEqual(a.failures, []);
  assert.deepEqual(b.failures, []);
} finally {
  await mobile?.close();
  await desktop?.close();
  await clean();
}
