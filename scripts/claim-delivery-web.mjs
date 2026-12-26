import { start, clean, Client, url } from "./fixture.mjs";
import { webkit, chromium } from "playwright";
import assert from "node:assert/strict";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const platform = mobile ? "mobile" : "desktop";
  const nick = "katya_" + platform;
  const me = await new Client().join("Катя", nick);
  const errors = [];
  for (const mode of ["all", "body", "cancel"]) {
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 340, height: 640 }
        : { width: 1160, height: 830 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(12000);
    let calls = 0,
      same = true,
      attempt;
    const before = await me.sync();
    await page.route("**/api/v1", async (route) => {
      const request = route.request(),
        body = request.postDataJSON();
      if (body.op !== "claim") return route.continue();
      if (attempt && body.attempt !== attempt) same = false;
      attempt = body.attempt;
      if (++calls > 1) return route.continue();
      if (mode === "body") {
        const response = await route.fetch();
        assert((await response.json()).ok);
        return route.fulfill({ response, body: "{" });
      }
      const res = await fetch(url + "/api/v1", {
        method: "POST",
        headers: {
          "X-XCN": request.headers()["x-xcn"],
          "Content-Type": "application/json",
          Origin: url,
          "X-XCN-Device": "guest",
        },
        body: request.postData(),
      });
      assert((await res.json()).ok);
      return route.abort("failed");
    });
    await page.goto(url + "/#link");
    await page.getByPlaceholder("Ник").fill(nick);
    await button(page, "Запросить привязку").click();
    const code = page.locator(".login .code");
    await code.waitFor();
    const [ticket] = (await me.sync()).tickets;
    assert.equal(ticket.code, await code.textContent());
    await me.api("approve", { id: ticket.id });
    await page.getByText(/Нет связи. Проверим/).waitFor();
    if (mode === "cancel") {
      await button(page, "Отменить заявку").click();
      await button(page, "Завершить вход").waitFor();
      assert.equal(calls, 1);
      await button(page, "Завершить вход").click();
    }
    await page
      .locator("aside .chat")
      .getByText("Общий", { exact: true })
      .waitFor();
    assert(same && attempt?.length === 64);
    assert.equal(calls, 2);
    assert.equal((await me.sync()).devices.length, before.devices.length + 1);
    const leaked = await page.evaluate(
      (secret) =>
        [
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
          location.href,
        ].some((s) => s.includes(secret)),
      attempt,
    );
    assert(!leaked);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS", platform, "same device after missing claim", mode);
  }
}
try {
  await start();
  for (const mobile of [false, true]) {
    const browser = await (mobile
      ? webkit.launch()
      : chromium.launch({ channel: "chrome" }));
    try {
      await run(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
