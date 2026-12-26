import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { owner, Client, start, clean, url } from "./fixture.mjs";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile, threadMode) {
  const mode = (mobile ? "phone" : "mac") + (threadMode ? "thread" : "chat");
  const user = await new Client().join("Сеня", mode);
  const title = "История " + mode;
  const room = (await owner.api("chat", { title, ids: [user.uid] })).id;
  const extra = threadMode
    ? { thread: (await owner.send("Дорожная карта", room)).seq }
    : {};
  const page = await browser.newPage({
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1170, height: 750 },
  });
  const total = threadMode ? 108 : 77;
  const ids = [];
  for (let i = 0; i < total; i++)
    ids.push((await owner.send("Запись №" + i, room, extra)).seq);
  const [name, value] = user.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  page.setDefaultTimeout(7800);
  const row = (id) => page.locator(".messages #m" + id);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let release, signal;
  const blocked = new Promise((r) => (release = r));
  const started = new Promise((r) => (signal = r));
  let requests = 0;
  const op = threadMode ? "thread" : "history";
  const more = button(
    page,
    threadMode ? "Предыдущие комментарии" : "Загрузить ещё",
  );
  await page.route("**/api/v1", async (route) => {
    const request = route.request().postDataJSON();
    if (request.op !== op || !request.before) return route.continue();
    requests++;
    const response = await route.fetch();
    if (requests === 1) {
      const body = await response.json();
      assert(
        body.messages.some((m) => m.seq === ids[2] && m.text === "Запись №2"),
      );
      signal();
      await blocked;
    }
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await page.goto(url);
    await page.locator("aside .chat").getByText(title, { exact: true }).click();
    if (threadMode) await page.locator(".threadButton").first().click();
    await row(ids.at(-1)).waitFor();
    const draft = page.locator(".compose textarea");
    await draft.fill("Сохранить черновик");
    assert.equal(await row(ids[0]).count(), 0);
    await more.click();
    await Promise.race([
      started,
      page.waitForTimeout(6000).then(() => {
        throw Error("No history request");
      }),
    ]);
    await owner.api("edit", {
      seq: ids[2],
      room,
      baseText: "Запись №2",
      text: "Новая редакция",
    });
    await owner.api("delete", { seq: ids[3], room });
    const tail = (await owner.send("Новое сообщение", room, extra)).seq;
    await row(tail).waitFor();
    if (!threadMode)
      await row(ids[2]).getByText("Новая редакция", { exact: true }).waitFor();
    release();
    await row(ids[0]).waitFor();
    await page.waitForTimeout(220);
    assert(
      (await row(ids[2]).innerText()).includes("Новая редакция"),
      mode + " stale page overwrote edit",
    );
    assert.equal(
      await row(ids[3]).count(),
      0,
      mode + " stale page restored deleted post",
    );
    assert.equal(await row(ids[2]).count(), 1);
    assert.equal(await row(tail).count(), 1);
    assert.equal(await draft.inputValue(), "Сохранить черновик");
    assert.equal(requests, 1);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      mode,
      "delayed page after edit, deletion and new post, no duplicates, draft preserved",
    );
  } finally {
    release();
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
    for (const thread of [false, true]) await run(browser, mobile, thread);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
