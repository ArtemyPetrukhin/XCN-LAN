import { start, Client, owner, url, dir, clean } from "./fixture.mjs";
import { chromium, webkit } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
// Use the disposable fixture only. Fill independent conversations with a
// shuffled order so date comparisons exercise the whole list.
let browser;
try {
  await start();
  const a = await new Client().join("Оля", "ola");
  const n = 83;
  const ids = Array.from({ length: n }, () => crypto.randomUUID());
  const title = (i) => "Проект " + String(i + 1).padStart(2, "0");
  const sql = [".timeout 6000", "BEGIN;"];
  for (const [i, id] of ids.entries()) {
    sql.push(
      "INSERT INTO rooms VALUES('" + id + "','" + title(i) + "','group');",
    );
    sql.push(
      "INSERT INTO members(room,uid,role) VALUES('" +
        id +
        "','" +
        owner.uid +
        "','admin'),('" +
        id +
        "','" +
        a.uid +
        "','member');",
    );
  }
  let chosen;
  for (let j = 0; j < n; j++) {
    const i = (43 * j) % n,
      id = ids[i];
    chosen = title(i);
    sql.push(
      "WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k+1 FROM n WHERE k<60) INSERT INTO messages(room,uid,cid,rev,body) SELECT '" +
        id +
        "','" +
        owner.uid +
        "','f-" +
        j +
        "-'||k,1,json_object('time','2026-11-01T00:00:00Z','text','Подготовка '||k) FROM n;",
    );
  }
  sql.push(
    "UPDATE members SET seen=coalesce((SELECT max(seq) FROM messages WHERE room=members.room),0); UPDATE members SET got=seen;",
    "UPDATE hub SET rev=2;",
    "COMMIT;",
  );
  execFileSync("sqlite3", [dir + "/space.db"], { input: sql.join("\n") });
  const folder = {
    id: crypto.randomUUID(),
    title: "Проекты",
    ids,
    color: "#51b4ff",
    sort: 0,
    hide: false,
  };
  await a.api("folder", { action: "save", id: folder.id, value: folder });
  const snapshot = await a.sync();
  const count = snapshot.messages.length;
  assert.equal(count, n * 60);
  for (const mobile of [false, true]) {
    browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 320, height: 568 }
        : { width: 1150, height: 735 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    const [name, value] = a.headers.Cookie.split("=");
    await page
      .context()
      .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
    page.setDefaultTimeout(7000);
    await page.goto(url);
    await page
      .locator("aside button.chat")
      .nth(n - 1)
      .waitFor();
    await page.waitForTimeout(200);
    const report = await page.evaluate(
      async ({ size }) => {
        const samples = [];
        const titles = new Set();
        for (let i = 0; i < 30; i++) {
          await new Promise(requestAnimationFrame);
          const name = i % 2 ? "Все" : "Проекты";
          const button = Array.from(
            document.querySelectorAll("aside .chips button"),
          ).find((el) => el.textContent === name);
          const panel = document.querySelector("aside");
          const start = performance.now();
          await new Promise((resolve, reject) => {
            const fail = setTimeout(() => {
              rec.disconnect();
              reject(Error("folder selection timed out"));
            }, 2500);
            const rec = new MutationObserver(() => {
              if (button.getAttribute("aria-pressed") === "true") {
                rec.disconnect();
                clearTimeout(fail);
                resolve();
              }
            });
            rec.observe(panel, {
              subtree: true,
              attributes: true,
              attributeFilter: ["aria-pressed"],
            });
            button.click();
          });
          // Measure click through forced layout, not compositor or network latency.
          panel.getBoundingClientRect();
          const elapsed = performance.now() - start;
          const first = panel.querySelector(".chat .pair strong").textContent;
          if (panel.querySelectorAll(".chat").length !== size + (i % 2))
            throw Error("folder size changed");
          titles.add(first);
          if (i >= 4) samples.push(elapsed);
        }
        samples.sort((a, b) => a - b);
        return {
          median: +samples[13].toFixed(1),
          p90: +samples[23].toFixed(1),
          best: +samples[0].toFixed(1),
          titles: [...titles],
        };
      },
      { size: n },
    );
    assert.deepEqual(report.titles, [chosen]);
    // The timing is diagnostic. Assertions cover the order and synchronization.
    console.log(
      "PASS",
      mobile ? "WebKit" : "Chrome",
      n,
      "groups",
      count,
      "loaded posts, correct order, click to layout (ms)",
      JSON.stringify(report),
    );
    if (snapshot.roomPinAPI) {
      const first = page.locator("aside .chat .pair strong").first();
      await a.api("roomPin", { room: ids[0], mode: "pin" });
      await page.waitForFunction(
        (name) =>
          document.querySelector("aside .chat .pair strong")?.textContent ===
          name,
        title(0),
      );
      assert.equal(await first.innerText(), title(0));
      await a.api("roomPin", { room: ids[0], mode: "unpin" });
      await page.waitForFunction(
        (name) =>
          document.querySelector("aside .chat .pair strong")?.textContent ===
          name,
        chosen,
      );
    }
    await browser.close();
    browser = undefined;
  }
} finally {
  await browser?.close();
  await clean();
}
