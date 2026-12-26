import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url } from "./fixture.mjs";
async function check(browser, mobile) {
  const trial = mobile ? "phone" : "desktop";
  const a = await new Client().join("Оля", "trip_" + trial);
  const b = await new Client().join("", "trip_" + trial, true, a);
  const room = a.uid,
    label = "Каникулы",
    renamed = "У моря",
    text = "Прогулка на маяк",
    filename = "Маршрут.txt";
  const change = (mode, args) =>
    b.api("manageCollection", {
      room,
      cid: crypto.randomUUID(),
      mode,
      ...args,
    });
  const current = async () => (await a.sync()).rooms.find((r) => r.id === room);
  const first = await change("create", { title: label });
  const original = (await current()).collectionKeys[label];
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1152, height: 750 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  page.setDefaultTimeout(6600);
  const attempted = [],
    errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let blocked = true;
  await page.route("**/api/v1", async (route) => {
    const d = route.request().postDataJSON();
    if (d.op === "send") {
      attempted.push(d);
      if (blocked)
        return route.fulfill({
          status: 500,
          json: { error: "Не удалось сохранить" },
        });
    }
    return route.continue();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const saved = () => page.locator("nav").getByText("Избранное").click();
  const select = async (name) => {
    await button("Подборки").click();
    await page
      .locator(".overlay .collectionLine .row")
      .getByText(name, { exact: true })
      .click();
    await title(name).waitFor();
  };
  const title = (name) =>
    page.locator(".savedTitle").getByText(name, { exact: true });
  const draft = page.locator(".compose textarea");
  const pending = page.locator(".pending").filter({ hasText: text });
  try {
    await page.goto(url);
    await saved();
    await select(label);
    await draft.fill(text);
    await button("Отправить").click();
    await pending.filter({ hasText: "Не удалось сохранить" }).waitFor();
    await page.locator(".findNotice").waitFor({ state: "hidden" });
    assert.equal(attempted[0].collectionKey, original);
    const next = await change("rename", {
      name: label,
      title: renamed,
      version: first.version,
    });
    await title(renamed).waitFor();
    await pending.waitFor();
    await page.reload();
    await saved();
    await select(renamed);
    await pending.waitFor();
    await pending.getByText("Действия").waitFor();
    assert(
      await pending.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <= innerWidth + 1,
      ),
    );
    if (!mobile)
      await page
        .locator("aside .collectionLine .row[aria-pressed=true]")
        .getByText(renamed)
        .waitFor();
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + trial + "-queued-note.png",
      });
    blocked = false;
    await pending.click();
    await button("Повторить отправку").click();
    await page.locator("article").getByText(text, { exact: true }).waitFor();
    await pending.waitFor({ state: "hidden" });
    assert.equal(attempted.length, 2);
    assert.equal(attempted[1].cid, attempted[0].cid);
    assert.equal((await current()).savedCounts.byName[renamed], 1);
    let arrive, allow;
    const waiting = new Promise((resolve) => (arrive = resolve));
    const release = new Promise((resolve) => (allow = resolve));
    await page.route("**/api/v1/upload?*", async (route) => {
      arrive();
      await release;
      await route.continue();
    });
    await page.locator(".dialog input[type=file]").setInputFiles({
      name: filename,
      mimeType: "text/plain",
      buffer: Buffer.from("Дойти по набережной до маяка"),
    });
    await Promise.race([
      waiting,
      page.waitForTimeout(5000).then(() => {
        throw Error("upload missing");
      }),
    ]);
    try {
      await change("remove", { name: renamed, version: next.version });
      await change("create", { title: renamed });
      await title(renamed).waitFor({ state: "hidden" });
      await draft.fill("Ещё одна идея");
    } finally {
      allow();
    }
    await page.locator("article").filter({ hasText: filename }).waitFor();
    assert.equal(attempted.at(-1).collectionKey, original);
    assert.equal(await draft.inputValue(), "Ещё одна идея");
    assert.deepEqual((await current()).savedCounts, {
      total: 2,
      byName: { [renamed]: 0 },
    });
    await select(renamed);
    await page.getByText("Ничего не найдено", { exact: true }).waitFor();
    assert.equal(await page.locator(".pending").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      trial,
      "failed note visible in collection after rename and reload, retry reaches the right place, upload survives deletion and name reuse",
    );
  } catch (e) {
    console.log((await page.locator("body").innerText()).slice(-810));
    throw e;
  } finally {
    await page.close();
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
    await check(browser, mobile);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
