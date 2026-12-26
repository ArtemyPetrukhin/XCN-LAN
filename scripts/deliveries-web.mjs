import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, url, owner, clean } from "./fixture.mjs";

async function test(browser, mobile) {
  const id = mobile ? "phone" : "desktop";
  const a = await new Client().join("Зоя", "got_" + id);
  const watch = await new Client().join("", "got_" + id, true, a);
  const groups = new Map();
  for (let i = 0; i < 131; i++) {
    const { id: room } = await owner.api("chat", {
      ids: [a.uid],
      title: "Встреча " + (i + 1),
    });
    const { seq } = await owner.send("Пора " + i, room);
    groups.set(room, seq);
  }
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1150, height: 768 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, sameSite: "Strict", httpOnly: true }]);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const attempts = [],
    legacy = [];
  let fail = true,
    modern = true;
  await page.route("**/api/v1", async (route) => {
    const payload = route.request().postDataJSON();
    if (payload.op === "delivered") {
      assert(modern);
      attempts.push(payload.items);
      if (fail) {
        fail = false;
        return route.fulfill({
          status: 503,
          json: { error: "Попробуйте снова" },
        });
      }
    }
    if (payload.op === "sync" && !modern) {
      const response = await route.fetch();
      const data = await response.json();
      delete data.deliveryAPI;
      return route.fulfill({ response, json: data });
    }
    if (payload.op === "ack") legacy.push(payload);
    return route.continue();
  });
  async function delivered(room, seq) {
    for (let h = 0; h < 70; h++) {
      const items = (await watch.sync()).rooms.filter((r) => groups.has(r.id));
      if (
        room
          ? items.some((r) => r.id === room && r.got === seq)
          : items.every((r) => groups.get(r.id) === r.got)
      ) {
        assert.equal(items.length, groups.size);
        assert(items.every((r) => r.seen === 0 && r.unread > 0));
        return;
      }
      await page.waitForTimeout(65);
    }
    assert.fail("not delivered");
  }
  try {
    await page.goto(url);
    await page.locator("aside .chat").nth(130).waitFor({ timeout: 9000 });
    await delivered();
    await page.waitForTimeout(200);
    assert.equal(legacy.length, 0);
    assert.equal(attempts.length, 3);
    assert.deepEqual(attempts[1], attempts[0]);
    assert.equal(Object.keys(attempts[1]).length, 128);
    assert.equal(Object.keys(attempts[2]).length, 3);
    assert.deepEqual(
      { ...attempts[1], ...attempts[2] },
      Object.fromEntries(groups),
    );
    console.log(
      "PASS",
      id,
      "131 rooms, one transient failure, 128 + 3 delivery marks, all messages remain unread",
    );
    modern = false;
    await page.reload();
    await page.locator("aside .chat").nth(130).waitFor({ timeout: 8500 });
    const room = groups.keys().next().value;
    const { seq } = await owner.send("Бронь", room);
    await delivered(room, seq);
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0].seq, seq);
    assert.equal(legacy[0].room, room);
    assert(!legacy[0].read);
    console.log(
      "PASS",
      id,
      "server without delivery flag uses individual non-read acknowledgements",
    );
    assert.deepEqual(errors, []);
  } finally {
    // A delivered mark can trigger a final sync as the assertions finish.
    // Complete the intercepted response before closing its request context.
    await page.unrouteAll({ behavior: "wait" });
    await page.context().close();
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
      await test(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
