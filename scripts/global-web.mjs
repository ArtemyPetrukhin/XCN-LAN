import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, owner, Client, clean, url } from "./fixture.mjs";

const btn = (el, name) => el.getByRole("button", { name, exact: true });
async function check(browser, mobile) {
  const tag = mobile ? "mobile" : "desktop";
  const user = await new Client().join("Лия Белова", "lia_" + tag);
  const title = "Летняя экспедиция · " + (mobile ? "юг" : "север");
  const { id: room } = await owner.api("chat", { title, ids: [user.uid] });
  const { seq: old } = await owner.send(
    "Ищи синий атлас в рюкзаке на причале.",
    room,
  );
  const { seq: root } = await owner.send("Кто берёт палатку?", room);
  const { seq: thread } = await owner.send(
    "Возьму, у меня ещё атлас рек.",
    room,
    { thread: root },
  );
  const { seq: other } = await user.send("Скачала атлас островов", room);
  const { seq: task } = await owner.send("Подготовка к походу", room, {
    tasks: ["Сверить атлас", "Отметить маршрут"],
  });
  const { seq: poll } = await owner.send("Выбирайте", room, {
    anonymous: true,
    options: ["Печатный атлас", "GPS"],
  });
  const { seq: saved } = await user.api("save", {
    room: user.uid,
    seq: old,
    cid: crypto.randomUUID(),
  });
  for (let i = 1; i <= 107; i++)
    await user.send("Подсказка " + i, room, { thread: root });
  const captions = [];
  for (let i = 1; i <= 105; i++)
    captions.push((await owner.send("Летняя переправа · " + i, room)).seq);
  const last = captions.at(-1);
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1180, height: 752 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(7100);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = user.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  const side = page.locator("aside");
  const input = side.getByPlaceholder("Чаты, люди, сообщения");
  const result = (seq) => side.locator("#global-hit-" + seq);
  const box = page.locator(".messages");
  const targets = (seq) => box.locator("#m" + seq + '[aria-current="true"]');
  const editor = page.locator(".compose textarea");
  const returnSearch = btn(page.locator(".jumpHeader"), "К результатам");
  const kind = side.getByLabel("Тип сообщения во всех чатах");
  const shot = async (suffix) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + tag + "-global-" + suffix + ".png",
        animations: "disabled",
      });
  };
  const current = async (seq) => {
    await targets(seq).waitFor();
    await page.waitForFunction((s) => {
      const hit = document.getElementById("m" + s)?.getBoundingClientRect();
      const rect = document.querySelector(".messages")?.getBoundingClientRect();
      return !!hit && !!rect && hit.bottom > rect.top && hit.top < rect.bottom;
    }, seq);
  };
  const count = async (n) =>
    page.waitForFunction(
      (n) => document.querySelectorAll("aside .globalHit").length === n,
      n,
    );
  let release;
  try {
    await page.goto(url);
    await side.locator(".chat").getByText(title, { exact: true }).waitFor();
    const seen = async () =>
      (await user.sync()).rooms.find((r) => r.id === room).seen;
    const before = await seen();
    if (!mobile) {
      await page.keyboard.press("Control+k");
      await page.waitForFunction(
        () =>
          document.activeElement ===
          document.querySelector("aside input[type=search]"),
      );
    }
    await input.fill("АТЛАС");
    await count(6);
    assert.equal(await result(old).locator("mark").innerText(), "атлас");
    assert.match(await result(thread).innerText(), /Ветка/);
    assert.match(await result(saved).innerText(), /Избранное/);
    assert.match(await result(task).innerText(), /Сверить/);
    assert.match(await result(poll).innerText(), /Печатный/);
    await shot("hits");
    await result(old).click();
    await current(old);
    assert.equal(await targets(old).locator("mark").textContent(), "атлас");
    assert.equal(await box.locator("#m" + last).count(), 0);
    assert.equal(
      await seen(),
      before,
      "reading a hit marked later messages read",
    );
    await shot("open");
    await editor.fill("Вернусь к черновику");
    if (!mobile) {
      await result(other).click();
      await current(other);
      assert.equal(await editor.inputValue(), "Вернусь к черновику");
    }
    await returnSearch.click();
    await input.waitFor();
    assert.equal(await input.inputValue(), "АТЛАС");
    await btn(side.locator(".globalScopes"), "Сообщения").click();
    await kind.selectOption("comments");
    await count(1);
    await result(thread).click();
    await current(thread);
    await page.locator(".threadView").waitFor();
    await editor.fill("Ответ в ветке");
    await shot("thread");
    await page.goBack();
    await kind.waitFor();
    assert.equal(await kind.inputValue(), "comments");
    assert.equal(await input.inputValue(), "АТЛАС");
    await kind.selectOption("tasks");
    await count(1);
    await result(task).waitFor();
    await kind.selectOption("polls");
    await result(poll).waitFor();
    await kind.selectOption("");
    await count(6);
    await result(saved).click();
    await current(saved);
    await page.keyboard.press("Escape");
    await input.waitFor();
    await result(other).click();
    await current(other);
    assert.equal(await editor.inputValue(), "Вернусь к черновику");
    await returnSearch.click();
    await input.waitFor();
    await result(thread).click();
    await current(thread);
    assert.equal(await editor.inputValue(), "Ответ в ветке");
    await returnSearch.click();
    await input.waitFor();
    console.log(
      "PASS",
      tag,
      "global hit, same-room jump, saved original, filters, thread and independent drafts without read receipts",
    );

    await input.fill("переправа");
    await count(30);
    await result(last).waitFor();
    await input.press("ArrowDown");
    await side.locator("#global-hit-" + last + "[aria-current=true]").waitFor();
    await input.press("Enter");
    await current(last);
    await returnSearch.click();
    await input.waitFor();
    const earlier = btn(side, "Более ранние результаты");
    const later = btn(side, "Более новые результаты");
    await earlier.click();
    await result(captions[74]).waitFor();
    await shot("pages");
    await earlier.click();
    await result(captions[44]).waitFor();
    await earlier.click();
    await result(captions[14]).waitFor();
    await count(15);
    await result(captions[0]).click();
    await current(captions[0]);
    await returnSearch.click();
    await input.waitFor();
    assert.equal(await side.locator(".globalPages span").innerText(), "Стр. 4");
    await result(captions[0]).waitFor();
    await later.click();
    await result(captions[44]).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    await btn(side.locator(".globalScopes"), "Чаты").click();
    await input.fill("экспедиция");
    await side.locator(".chat").getByText(title, { exact: true }).waitFor();
    await btn(side.locator(".globalScopes"), "Люди").click();
    await input.fill("@vera");
    await side.locator(".person").first().waitFor();
    await btn(side.locator(".globalScopes"), "Всё").click();
    console.log(
      "PASS",
      tag,
      "four pages, keyboard selection, query return and separate user and chat sections",
    );

    let ready;
    const held = new Promise((r) => (ready = r));
    const gate = new Promise((r) => (release = r));
    let fail = true;
    await page.route("**/api/v1", async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "searchAll" && data.query === "палатку") {
        const response = await route.fetch();
        ready();
        await gate;
        return route.fulfill({ response }).catch(() => {});
      }
      if (data.op === "searchAll" && fail && data.query === "островов") {
        fail = false;
        return route.fulfill({
          status: 503,
          json: { error: "Попробуйте позже" },
        });
      }
      return route.continue();
    });
    await input.fill("палатку");
    await Promise.race([
      held,
      page.waitForTimeout(4500).then(() => {
        throw Error("Request not intercepted");
      }),
    ]);
    await input.fill("островов");
    await btn(side, "Повторить поиск").click();
    await result(other).waitFor();
    release();
    await page.waitForTimeout(300);
    assert.equal(await result(root).count(), 0);
    await user.api("edit", {
      room,
      seq: other,
      baseText: "Скачала атлас островов",
      text: "Купила карту",
    });
    await result(other).waitFor({ state: "detached" });
    await input.fill("переправа");
    await result(last).waitFor();
    await owner.api("delete", { room, seq: last });
    await result(last).waitFor({ state: "detached" });
    await result(captions[99]).click();
    await current(captions[99]);
    await owner.api("member", { room, id: user.uid, role: "remove" });
    await input.waitFor();
    await count(0);
    await side.getByText("Ничего не найдено", { exact: true }).waitFor();
    assert.equal(await targets(captions[99]).count(), 0);
    await input.fill("атлас");
    await result(saved).waitFor();
    await count(1);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      tag,
      "late response, retry, live edit and deletion, membership revocation and saved copy",
    );
    const { seq: wide } = await user.send(
      "🌊".repeat(80) + "ФАРВАТЕР" + "🌊".repeat(80),
      user.uid,
    );
    await input.fill("фарватер");
    const emphasis = result(wide).locator("mark");
    await emphasis.waitFor();
    await shot("wide");
    const visible = await emphasis.evaluate((el) => {
      const lines = el.parentElement.getBoundingClientRect();
      const match = el.getClientRects()[0];
      return (
        !!match &&
        match.top >= lines.top - 1 &&
        match.bottom <= lines.bottom + 1
      );
    });
    assert(visible, "Long prefix hid the highlighted word in the sidebar");
    // A successful chat request can precede its first room list by hundreds
    // of milliseconds. This is distinct from removal of a known room.
    let delayed = false;
    await page.route("**/api/v1", async (route) => {
      const data = route.request().postDataJSON();
      if (data.op === "sync") {
        delayed = true;
        await new Promise((resolve) => setTimeout(resolve, 400));
        return route.continue().catch(() => {});
      }
      return route.fallback();
    });
    await input.fill("@vera");
    await side.locator(".person").first().click();
    await page
      .locator(".identity")
      .getByText("Вера", { exact: true })
      .waitFor();
    assert(delayed);
    await editor.fill("Здравствуйте");
    await btn(page, "Отправить").click();
    await box.getByText("Здравствуйте", { exact: true }).first().waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      tag,
      "visible Unicode preview and new direct chat with delayed first sync",
    );
  } catch (e) {
    console.error(tag, (await side.innerText()).slice(0, 320), errors);
    await shot("failed");
    throw e;
  } finally {
    release?.();
    await page.close();
  }
}
let browser;
try {
  await start();
  await owner.sync();
  for (const mobile of [false, true]) {
    browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    await check(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
