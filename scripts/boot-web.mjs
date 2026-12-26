import { start, owner, url, clean, Client } from "./fixture.mjs";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
const motion = /\/assets\/WallpaperPlayer-.*\.js/;
const scriptSize = async (page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((r) => r.name.includes("/assets/"))
      .map((r) => ({
        file: r.name.split("/").pop(),
        clear: r.decodedBodySize,
        wire: r.transferSize,
      })),
  );
async function check(browser, mobile) {
  const kind = mobile ? "mobile" : "desktop",
    pOpts = {
      isMobile: mobile,
      hasTouch: mobile,
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1260, height: 770 },
    };
  const me = await new Client().join("Рита", "rita_" + kind);
  const [name, value] = me.headers.Cookie.split("=");
  const errors = [],
    foreign = [];
  const observe = (page) => {
    page.setDefaultTimeout(6500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== url)
        foreign.push(req.url());
    });
  };
  const p = await browser.newPage(pOpts);
  observe(p);
  await p
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  const requested = [];
  p.on("request", (r) => requested.push(r.url()));
  const results = [];
  for (const warm of [false, true]) {
    await p.goto(url);
    await p.locator("aside .chat").getByText("Общий", { exact: true }).click();
    const field = p.locator(".compose textarea");
    await field.waitFor();
    await p.waitForTimeout(400);
    assert.equal(
      requested.filter((f) => motion.test(f)).length,
      0,
      "motion bundle before enabling effects",
    );
    const list = await scriptSize(p);
    assert(list.some((r) => r.file.endsWith(".js")));
    const size = list.reduce((a, v) => a + v.wire, 0);
    if (warm) assert(size < 4096, JSON.stringify(list));
    else assert(size > 0 && size < 450000, JSON.stringify(list));
    results.push(size);
    if (!warm) await p.goto("about:blank");
  }
  await p.locator(".compose textarea").fill("На связи · " + kind);
  await p.getByRole("button", { name: "Отправить", exact: true }).click();
  await p
    .locator("article")
    .getByText("На связи · " + kind, { exact: true })
    .waitFor();
  assert(
    (await owner.sync()).messages.some((m) => m.text === "На связи · " + kind),
  );
  await p.goto(url);
  await p.locator("nav").getByText("Настройки", { exact: true }).click();
  await p.getByText("О приложении", { exact: true }).click();
  const about = p.locator(".about");
  const version = await about.locator("h2").innerText();
  const build = await about.locator("small").innerText();
  assert.match(version, /^ХСН · LAN \d+(?:\.\d+)+$/);
  assert.match(build, /^Сборка \d+ · Веб$/);
  await about.getByRole("button", { name: "Показать расшифровку ХСН" }).click();
  await about.getByText("Хрен с ним", { exact: true }).waitFor();
  await about.getByRole("button", { name: "Показать версию" }).click();
  await about.getByText(version, { exact: true }).waitFor();
  console.log("PASS", kind, version, build);
  await p.close();
  console.log(
    "PASS",
    kind,
    "restored session without animated wallpaper, cold/warm bytes",
    results.join("/"),
    "and message delivery",
  );
  const guest = await browser.newPage({ ...pOpts, reducedMotion: "reduce" });
  observe(guest);
  const requestedMotion = [];
  guest.on("request", (r) => {
    if (motion.test(r.url())) requestedMotion.push(r.url());
  });
  await guest.goto(url);
  await guest.getByPlaceholder("Имя", { exact: true }).waitFor();
  await guest.waitForTimeout(350);
  assert.equal(requestedMotion.length, 0);
  await guest.emulateMedia({ reducedMotion: "no-preference" });
  const canvas = guest.locator(".liveWallpaper canvas");
  await canvas.waitFor();
  assert.equal(requestedMotion.length, 1);
  await guest.emulateMedia({ reducedMotion: "reduce" });
  await canvas.waitFor({ state: "detached" });
  await guest.emulateMedia({ reducedMotion: "no-preference" });
  await canvas.waitFor();
  assert.equal(requestedMotion.length, 1);
  await guest.close();
  console.log(
    "PASS",
    kind,
    "motion stays unloaded until allowed; reduced motion stops animation and resumes without a second download",
  );
  const limited = await browser.newPage(pOpts);
  observe(limited);
  let failed = 0;
  await limited.route(motion, (route) => {
    failed++;
    return route.abort();
  });
  await limited.goto(url);
  const input = limited.getByPlaceholder("Имя", { exact: true });
  await input.waitFor();
  await input.fill("Гриша");
  await limited.getByPlaceholder("Ник", { exact: true }).fill("grisha_" + kind);
  await limited.waitForTimeout(500);
  assert(failed > 0);
  assert.equal(await input.inputValue(), "Гриша");
  await limited.getByText("Продолжить", { exact: true }).click();
  let ticket;
  for (let i = 0; i < 40 && !ticket; i++) {
    ticket = (await owner.sync()).tickets.find(
      (t) => t.nick === "grisha_" + kind,
    );
    if (!ticket) await limited.waitForTimeout(70);
  }
  assert(ticket);
  await owner.api("approve", { id: ticket.id });
  await limited
    .locator("aside .chat")
    .getByText("Общий", { exact: true })
    .click();
  await limited.locator(".compose textarea").waitFor();
  await limited.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(foreign, []);
  console.log(
    "PASS",
    kind,
    "login and chat remain usable when the optional motion chunk fails; no external requests",
  );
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
