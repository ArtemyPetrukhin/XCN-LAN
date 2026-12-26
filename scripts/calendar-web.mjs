import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium, webkit } from "playwright";
import { owner, start, dir, Client, url, clean } from "./fixture.mjs";
const cases = [
  {
    zone: "Europe/Moscow",
    now: "2026-12-26T01:00:00Z",
    next: "2026-12-26T21:00:01Z",
    dates: [
      "2025-12-24T14:58:00Z",
      "2026-12-24T14:59:00Z",
      "2026-12-25T20:59:59.999999999Z",
      "2026-12-25T21:00:00.000000003Z",
      "2026-12-25T23:59:00Z",
      "2026-12-26T00:00:00Z",
      "2026-12-26T00:03:00Z",
    ],
    labels: ["24 декабря 2025", "24 декабря", "Вчера", "Сегодня"],
    later: ["24 декабря 2025", "24 декабря", "25 декабря", "Вчера"],
    times: ["17:58", "17:59", "23:59", "00:00", "02:59", "03:00", "03:03"],
    joined: [false, false, false, false, false, true, false],
  },
  {
    zone: "America/Los_Angeles",
    now: "2026-11-02T07:59:42Z",
    advance: true,
    next: "2026-11-02T08:01:00Z",
    dates: [
      "2026-11-01T06:59:59Z",
      "2026-11-01T07:00:00Z",
      "2026-11-01T08:15:00Z",
      "2026-11-01T09:15:00Z",
      "2026-11-02T07:48:59Z",
      "2026-11-02T07:49:00Z",
    ],
    labels: ["Вчера", "Сегодня"],
    later: ["31 октября", "Вчера"],
    times: ["23:59", "00:00", "01:15", "01:15", "23:48", "23:49"],
    joined: [false, false, false, false, false, true],
  },
  {
    zone: "Pacific/Kiritimati",
    now: "2027-01-01T01:00:00Z",
    next: "2027-01-01T10:01:00Z",
    dates: [
      "2026-12-30T07:15:00Z",
      "2026-12-31T09:59:59Z",
      "2026-12-31T10:00:00Z",
    ],
    labels: ["30 декабря 2026", "Вчера", "Сегодня"],
    later: ["30 декабря 2026", "31 декабря 2026", "Вчера"],
    times: ["21:15", "23:59", "00:00"],
    joined: [false, false, false],
  },
];
async function check(browser, mobile, test, idx) {
  const name = (mobile ? "phone" : "desktop") + idx;
  const user = await new Client().join("Алиса", name);
  const title = "Часовой пояс " + idx;
  const room = (await owner.api("chat", { title, ids: [user.uid] })).id;
  const ids = [];
  for (const [i, time] of test.dates.entries()) {
    const seq = (
      await owner.send(i === 0 ? "Привезу пирог" : "Встреча " + i, room)
    ).seq;
    ids.push(seq);
    execFileSync("sqlite3", [
      dir + "/space.db",
      ".timeout 5000",
      "UPDATE messages SET body=json_set(body,'$.time','" +
        time +
        "') WHERE seq=" +
        seq,
    ]);
  }
  const page = await browser.newPage({
    isMobile: mobile,
    timezoneId: test.zone,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1010, height: 740 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  const [key, val] = user.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([
      { name: key, value: val, url, httpOnly: true, sameSite: "Strict" },
    ]);
  try {
    if (test.advance) await page.clock.install({ time: new Date(test.now) });
    else await page.clock.setFixedTime(new Date(test.now));
    await page.goto(url);
    const chat = page
      .locator("aside .chat")
      .filter({ has: page.getByText(title, { exact: true }) });
    await chat.click();
    const area = page.locator(".messages");
    await area.locator("#m" + ids.at(-1)).waitFor();
    assert.deepEqual(
      await area.locator(".date").allTextContents(),
      test.labels,
      test.zone,
    );
    assert.deepEqual(
      (await area.locator("article .time time").allTextContents()).map((v) =>
        v.trim(),
      ),
      test.times,
    );
    assert.deepEqual(
      await area
        .locator("article")
        .evaluateAll((rows) =>
          rows.map((el) => el.classList.contains("group")),
        ),
      test.joined,
    );
    assert.equal(
      await area.locator("article time").first().getAttribute("datetime"),
      test.dates[0],
    );
    assert(
      (
        await area.locator("article time").first().getAttribute("title")
      ).includes(String(test.dates[0].slice(0, 4))),
    );
    const field = page.locator(".compose textarea");
    await field.fill("Договорились");
    if (process.env.SHOTS && idx === 0)
      await page.screenshot({
        animations: "disabled",
        path: process.env.SHOTS + "/" + name + "-calendar.png",
      });
    if (test.advance) await page.clock.fastForward(19000);
    else {
      await page.clock.setFixedTime(new Date(test.next));
      await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    }
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".messages .date")].at(-1)
          ?.textContent === "Вчера",
    );
    assert.deepEqual(await area.locator(".date").allTextContents(), test.later);
    assert.equal(await field.inputValue(), "Договорились");
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth > innerWidth),
      false,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      name,
      test.zone,
      test.advance
        ? "local day, time labels and midnight in foreground"
        : "local day, gap, time labels and midnight after wake",
    );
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
    for (const [idx, test] of cases.entries())
      await check(browser, mobile, test, idx);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
