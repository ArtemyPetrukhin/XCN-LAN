import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, Client, clean, owner, url } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const id = mobile ? "phone" : "desktop",
    nick = "theme_" + id;
  const a = await new Client().join("Леся", nick),
    b = await new Client().join("", nick, true, a);
  const api = (details) => b.api("themeLibrary", details ?? { mode: "list" });
  const errors = [],
    p = await browser.newPage({
      isMobile: mobile,
      hasTouch: mobile,
      viewport: mobile
        ? { width: 320, height: 568 }
        : { width: 1160, height: 750 },
    });
  const [name, value] = a.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  const panel = p.getByRole("dialog"),
    lib = panel.locator(".myThemes"),
    chat = p.locator(".dialog");
  const click = (t) => button(lib, t).click();
  const edit = (t) => click("Изменить тему «" + t + "»");
  const apply = (t) => button(lib, "Применить тему «" + t + "»");
  const open = async () => {
    await button(p, "Добавить").click();
    await panel.getByText("Оформление чата", { exact: true }).click();
    await lib.waitFor();
  };
  const snap = async (label) => {
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + id + "-my-themes-" + label + ".png",
      });
  };
  const input = lib.getByRole("textbox", { name: "Название темы" });
  const fits = async () =>
    assert(
      await lib.evaluate((box) =>
        [box, ...box.querySelectorAll("button, form, .themeButtons")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
      "overflow",
    );
  const original = "Море после дождя",
    long = "Берег в последнюю пятницу октября 🍂";
  const preset = (t) => button(panel.locator(".designPresets"), t).click();
  const save = "Сохранить текущую";
  try {
    const room = (
      await owner.api("chat", { title: "Мастерская " + id, ids: [a.uid] })
    ).id;
    await owner.send("Выбираем оформление");
    await owner.send("Тема из общего", room);
    if (mobile) await b.api("prefs", { key: "theme", value: 0 });
    await p.goto(url);
    await p.locator("aside .chat").getByText("Общий", { exact: true }).click();
    await open();
    await preset("Бриз");
    await click(save);
    await input.fill("🎈".repeat(41));
    assert(await button(lib, "Сохранить").isDisabled());
    await input.fill(original);
    await snap("save");
    const attempts = [];
    const lost = async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "themeLibrary" && data.mode === "create") {
        attempts.push(data);
        if (attempts.length === 1) {
          assert((await route.fetch()).ok());
          return route.abort();
        }
      }
      return route.continue();
    };
    await p.route("**/api/v1", lost);
    await input.press("Enter");
    await apply(original).waitFor();
    await lib.locator(".themeEditor").waitFor({ state: "detached" });
    await p.unroute("**/api/v1", lost);
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[0], attempts[1]);
    const stored = await api();
    assert.equal(stored.items.length, 1);
    const [one] = stored.items;
    assert.equal(one.design.motionFX.kind, "wind");
    assert(!one.design.rooms);
    await preset("Коралл");
    await apply(original).click();
    await panel.locator('.designPreview[data-motion-fx="wind"]').waitFor();
    await edit(original);
    await input.fill(long);
    await click("Переименовать");
    await apply(long).waitFor();
    await fits();
    await preset("Чертёж");
    await edit(long);
    await click("Заменить");
    await snap("replace");
    await click("Заменить тему");
    await lib.locator(".themeEditor").waitFor({ state: "detached" });
    let [changed] = (await api()).items;
    assert.equal(changed.design.motionFX.kind, "none");
    assert.equal(changed.design.font, "mono");
    await snap("list");
    await edit(long);
    await api({
      mode: "rename",
      id: one.id,
      title: "С компьютера",
      version: changed.version,
    });
    await lib.getByText(/Тема изменилась/).waitFor();
    await click("Закрыть редактор темы");
    await apply("С компьютера").waitFor();
    await edit("С компьютера");
    await input.press("Escape");
    await input.waitFor({ state: "detached" });
    await lib.waitFor();
    console.log(
      "PASS",
      id,
      "save via Enter, live theme restored, rename, replace and version control",
    );
    await preset("Бриз");
    await button(panel, "Готово").click();
    await panel.waitFor({ state: "hidden" });
    for (let n = 0; n < 60; n++) {
      if (
        (await b.sync()).settings.chatStyle?.rooms?.general?.motionFX?.kind ===
        "wind"
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await p.reload();
    await p
      .locator("aside .chat")
      .getByText("Мастерская " + id, { exact: true })
      .click();
    let listCalls = 0;
    const drop = async (route) => {
      const d = route.request().postDataJSON();
      if (d.op === "themeLibrary" && d.mode === "list" && ++listCalls === 1)
        return route.abort();
      return route.continue();
    };
    await p.route("**/api/v1", drop);
    await open();
    await click("Загрузить темы ещё раз");
    await apply("С компьютера").waitFor();
    await p.unroute("**/api/v1", drop);
    await preset("Атлас");
    await apply("С компьютера").click();
    await panel
      .locator('.designPreview[data-font="mono"][data-motion-fx="none"]')
      .waitFor();
    for (let i = 0; i < 3; i++)
      await api({
        mode: "create",
        title: "Своя " + i,
        id: crypto.randomUUID(),
        design: { ...changed.design, corners: 12 + i },
      });
    await click("Все темы · 4");
    await edit("С компьютера");
    await click("Удалить тему");
    await fits();
    assert(
      await button(lib, "Удалить").evaluate((el) => {
        const style = getComputedStyle(el);
        const sample = document.createElement("span");
        sample.style.color = "var(--danger)";
        el.appendChild(sample);
        const danger = getComputedStyle(sample).color;
        sample.remove();
        return style.backgroundColor === danger;
      }),
    );
    await snap("remove");
    await click("Назад");
    await click("Удалить тему");
    await click("Удалить");
    await apply("С компьютера").waitFor({ state: "detached" });
    await lib.locator(".themeEditor").waitFor({ state: "detached" });
    assert.equal((await api()).items.length, 3);
    await button(panel, "Готово").click();
    await chat.waitFor();
    assert.equal(await chat.getAttribute("data-font"), "mono");
    assert.equal(await chat.getAttribute("data-motion-fx"), "none");
    let rooms;
    for (let n = 0; n < 60; n++) {
      rooms = (await b.sync()).settings.chatStyle?.rooms;
      if (rooms?.[room]?.font === "mono") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(rooms?.[room]?.font, "mono");
    assert.equal(rooms.general.motionFX.kind, "wind");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "reload, interrupted sync, linked sessions, hidden rows, deletion keeps applied design",
    );
  } catch (e) {
    await snap("failure");
    console.error(errors);
    throw e;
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
    await run(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
