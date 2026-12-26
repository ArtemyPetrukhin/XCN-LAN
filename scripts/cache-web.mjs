import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import {
  Client,
  start,
  stop,
  clean,
  cfg,
  owner,
  node,
  url,
} from "./fixture.mjs";

async function room(ctx, name) {
  const page = await ctx.newPage();
  await page.goto(url);
  await page.getByText(name, { exact: true }).first().click();
  const field = page.getByPlaceholder("Сообщение", { exact: true });
  await field.waitFor();
  await page.locator("main > .notice").waitFor({ state: "hidden" });
  return { page, field };
}

// Keep a transaction open in a different tab, then close the writer while
// its commit is still queued. No arbitrary sleep stands in for durability.
async function holdWriter(page) {
  await page.evaluate(
    () =>
      new Promise((ok, fail) => {
        const open = indexedDB.open("xcn", 1);
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("account", "readwrite");
          const store = tx.objectStore("account");
          const until = Date.now() + 4500;
          window.holdDraft = true;
          const keep = () => {
            store.get("pause-test").onsuccess = () => {
              ok();
              if (window.holdDraft && Date.now() < until) keep();
            };
          };
          keep();
          tx.oncomplete = () => db.close();
        };
      }),
  );
}
async function draftRecovery(ctx, holder, title, id) {
  const prefix = "xcn.pending.draft.1:";
  let active = await room(ctx, title);
  const values = [
    ["Кофе ☕️\nза мной"],
    ["Кофе и чай", "Кофе, чай и лёд"],
    ["Чай", ""],
  ];
  for (const batch of values) {
    await holdWriter(holder);
    try {
      for (const text of batch) await active.field.fill(text);
      await active.page.close();
    } finally {
      await holder.evaluate(() => {
        window.holdDraft = false;
      });
    }
    active = await room(ctx, title);
    assert.equal(
      await active.field.inputValue(),
      batch.at(-1),
      "interrupted draft transaction",
    );
    await active.page.waitForFunction(
      (prefix) =>
        !Object.keys(localStorage).some((key) => key.startsWith(prefix)),
      prefix,
    );
  }
  // Simulate the tab disappearing just after commit, before the mirror's
  // cleanup runs. The completed send must not come back as a draft.
  const old = "Уезжаем в шесть " + id;
  await holdWriter(holder);
  let stored;
  try {
    await active.field.fill(old);
    stored = await active.page.evaluate((prefix) => {
      const key = Object.keys(localStorage).find((key) =>
        key.startsWith(prefix),
      );
      return key && [key, localStorage.getItem(key)];
    }, prefix);
    assert(stored);
  } finally {
    await holder.evaluate(() => {
      window.holdDraft = false;
    });
  }
  await active.page.waitForFunction(
    (prefix) =>
      !Object.keys(localStorage).some((key) => key.startsWith(prefix)),
    prefix,
  );
  await active.page
    .getByRole("button", { name: "Отправить", exact: true })
    .click();
  await active.page
    .locator("article .body")
    .getByText(old, { exact: true })
    .waitFor();
  await active.page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    stored,
  );
  await active.page.close();
  active = await room(ctx, title);
  assert.equal(
    await active.field.inputValue(),
    "",
    "confirmed draft resurrected",
  );
  assert.equal(
    await active.page.evaluate(
      (prefix) =>
        Object.keys(localStorage).filter((key) => key.startsWith(prefix))
          .length,
      prefix,
    ),
    0,
  );
  await active.page.close();
  console.log(
    "PASS",
    id,
    "close while IndexedDB is busy, latest text restored, erase, post-send cleanup",
  );
}

async function expectDisconnected(tabs) {
  await Promise.all(
    tabs.map(({ page }) =>
      page
        .getByText(/Нет связи/)
        .first()
        .waitFor(),
    ),
  );
}

async function sendPending(tab, text) {
  await tab.field.fill(text);
  await tab.page
    .getByRole("button", { name: "Отправить", exact: true })
    .click();
  await tab.page.locator(".pending").filter({ hasText: text }).waitFor();
}

async function checkRecovery(ctx, me, page) {
  // A v1.3 record with a draft and a failed message must not be silently
  // submitted during migration. Seed it in a clean browser data store.
  const key = node + ":" + me.uid;
  const copy = {
    drafts: { general: "Сохранённый черновик" },
    queue: [
      {
        cid: crypto.randomUUID(),
        room: "general",
        text: "Старый текст",
        error: "Ожидает повтора",
      },
    ],
  };
  await page.evaluate(
    ({ key, copy }) =>
      new Promise((done, fail) => {
        const open = indexedDB.open("xcn", 1);
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("account", "readwrite");
          tx.oncomplete = () => {
            db.close();
            done();
          };
          tx.onabort = () => fail(tx.error);
          const store = tx.objectStore("account");
          store.clear();
          store.put(copy, key);
        };
      }),
    { key, copy },
  );
  await page.close();
  const a = await room(ctx, "Общий");
  assert.equal(await a.field.inputValue(), copy.drafts.general);
  const pending = a.page
    .locator(".pending")
    .filter({ hasText: "Ожидает повтора" });
  await pending.click();
  await a.page.getByText("Убрать из очереди", { exact: true }).click();
  await pending.waitFor({ state: "hidden" });
  const b = await room(ctx, "Общий");
  assert.equal(await b.field.inputValue(), copy.drafts.general);
  assert.equal(await b.page.locator(".pending").count(), 0);
  assert(!(await me.sync()).messages.some((m) => m.cid === copy.queue[0].cid));
  await owner.api("revoke", { id: me.device });
  await Promise.all(
    [a, b].map((tab) =>
      tab.page.getByText("Продолжить", { exact: true }).waitFor(),
    ),
  );
  const count = await b.page.evaluate(
    () =>
      new Promise((ok, fail) => {
        const open = indexedDB.open("xcn", 1);
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction("account").objectStore("account").count();
          req.onsuccess = () => {
            db.close();
            ok(req.result);
          };
        };
      }),
  );
  assert.equal(count, 0);
  console.log(
    "PASS v1.3 migration, failed message cancellation, revocation clears both tabs and disk",
  );
}

async function withoutStorage(browser) {
  const me = await new Client().join("Алексей", "alex");
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(10000);
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  await ctx.addCookies([
    {
      url,
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  try {
    await ctx.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        get() {
          throw new DOMException("Storage disabled", "SecurityError");
        },
      });
    });
    const tab = await room(ctx, "Общий");
    await tab.page.getByText(/Хранилище недоступно/).waitFor();
    await stop();
    await expectDisconnected([tab]);
    const text = "Текст без IndexedDB";
    await sendPending(tab, text);
    await tab.page
      .locator(".pending")
      .filter({ hasText: "Только в этой вкладке" })
      .waitFor();
    await start({ ...cfg, create: false });
    await tab.page
      .locator("article .body")
      .getByText(text, { exact: true })
      .waitFor();
    assert.equal(
      (await owner.sync()).messages.filter(
        (m) => m.uid === me.uid && m.text === text,
      ).length,
      1,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS blocked IndexedDB warning, in-memory queue survives reconnect",
    );
  } finally {
    await ctx.close();
  }
}

async function run(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Саша", "sasha-" + id);
  const peer = await new Client().join("Женя", "jenya-" + id);
  const group = "Летняя кухня";
  const { id: side } = await me.api("chat", { title: group, ids: [peer.uid] });
  const ctx = await browser.newContext({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1230, height: 840 },
  });
  ctx.setDefaultTimeout(10000);
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  await ctx.addCookies([
    {
      url,
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  try {
    const first = await room(ctx, "Общий");
    await draftRecovery(ctx, first.page, group, id);
    const second = await room(ctx, group);
    const draft1 = "Возьми печенье";
    const draft2 = "Кофе за мной";
    await first.field.fill(draft1);
    await second.field.fill(draft2);
    await first.page.close();
    await second.page.close();
    const a = await room(ctx, "Общий");
    const b = await room(ctx, group);
    assert.equal(
      await a.field.inputValue(),
      draft1,
      "second tab overwrote an unrelated draft",
    );
    assert.equal(await b.field.inputValue(), draft2);
    const mirror = await room(ctx, "Общий");
    assert.equal(await mirror.field.inputValue(), draft1);
    await mirror.field.blur();
    const nextText = "Обновлённый черновик";
    await a.field.fill(nextText);
    await mirror.page.waitForFunction(
      (expected) =>
        document.querySelector('textarea[placeholder="Сообщение"]')?.value ===
        expected,
      nextText,
    );
    // Simulate a suspended tab which cannot reach the server while another
    // tab has an open socket. Do not reload or refocus the healthy client.
    await mirror.page.route("**/health", (route) => route.abort());
    await mirror.page.evaluate(() =>
      window.dispatchEvent(new Event("offline")),
    );
    const cancelled = "Отменить до передачи " + id;
    await sendPending(mirror, cancelled);
    const waiting = a.page.locator(".pending").filter({ hasText: cancelled });
    await waiting.waitFor();
    await mirror.page
      .locator(".pending")
      .filter({ hasText: cancelled })
      .click();
    await mirror.page.getByText("Убрать из очереди", { exact: true }).click();
    await waiting.waitFor({ state: "hidden" });
    const handed = "Отправить из другой вкладки " + id;
    await sendPending(mirror, handed);
    await a.page.locator(".pending").filter({ hasText: handed }).waitFor();
    await mirror.page.close();
    await a.page
      .locator("article .body")
      .getByText(handed, { exact: true })
      .waitFor({ timeout: 4200 });
    assert.equal(
      (await owner.sync()).messages.filter((m) => m.text === handed).length,
      1,
    );
    assert(!(await owner.sync()).messages.some((m) => m.text === cancelled));
    console.log(
      "PASS",
      id,
      "connected window takes over the outbox after an offline tab closes",
    );
    await stop();
    await expectDisconnected([a, b]);
    const one = "От первой вкладки " + id;
    const two = "От второй вкладки " + id;
    await sendPending(a, one);
    await sendPending(b, two);
    await a.field.fill("Вечером встречаемся у моста");
    // Both windows close before the LAN returns. Nothing can be rescued
    // by a live JS instance. Only the shared, persisted outbox remains.
    await a.page.close();
    await b.page.close();
    await start({ ...cfg, create: false });
    const reopened = await room(ctx, "Общий");
    await reopened.page
      .locator("article .body")
      .getByText(one, { exact: true })
      .waitFor();
    const other = await room(ctx, group);
    await other.page
      .locator("article .body")
      .getByText(two, { exact: true })
      .waitFor();
    assert.equal(
      await reopened.field.inputValue(),
      "Вечером встречаемся у моста",
    );
    assert.equal(await other.field.inputValue(), "");
    const all = (await me.sync()).messages;
    assert.equal(
      all.filter((m) => m.room === "general" && m.text === one).length,
      1,
    );
    assert.equal(
      all.filter((m) => m.room === side && m.text === two).length,
      1,
    );
    assert.equal(
      (await owner.sync()).messages.some((m) => m.text === two),
      false,
    );
    await other.page.close();
    await checkRecovery(ctx, me, reopened.page);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "two tabs preserve drafts and queued sends in separate rooms across restart",
    );
  } finally {
    await ctx.close();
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
      if (!mobile) await withoutStorage(browser);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
