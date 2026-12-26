import { chromium, webkit } from "playwright";
import { owner, start, clean, Client, url } from "./fixture.mjs";
import assert from "node:assert/strict";
function silentTrack() {
  const size = 8000 * 8 * 2;
  const b = Buffer.alloc(size + 44);
  b.write("RIFF");
  b.writeUInt32LE(size + 36, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(size, 40);
  return b;
}

try {
  await start();
  const user = await new Client().join("Маша", "masha");
  const clips = [];
  for (let i = 0; i < 48; i++) {
    const file = await owner.upload(
      "general",
      "Запись " + (i + 1) + ".wav",
      silentTrack(),
    );
    const { seq } = await owner.send("", "general", { file });
    clips.push({ seq, file });
  }
  for (const mobile of [false, true]) {
    const browser = await (mobile
      ? webkit.launch()
      : chromium.launch({ channel: "chrome" }));
    try {
      const p = await browser.newPage({
        isMobile: mobile,
        hasTouch: mobile,
        viewport: mobile
          ? { width: 320, height: 568 }
          : { width: 1180, height: 796 },
      });
      const [name, value] = user.headers.Cookie.split("=");
      await p
        .context()
        .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
      const ids = new Set();
      let count = 0,
        bytes = 0;
      p.on("response", (res) => {
        const path = new URL(res.url()).pathname;
        if (!path.startsWith("/api/v1/file/")) return;
        ids.add(path.split("/").at(-1));
        count++;
        bytes += Number(res.headers()["content-length"] || 0);
      });
      await p.goto(url);
      await p
        .locator("aside .chat")
        .getByText("Общий", { exact: true })
        .click();
      await p.locator(".messages .voiceCard").first().waitFor();
      await p.waitForTimeout(1650);
      console.log(
        mobile ? "phone" : "desktop",
        await p.locator(".messages .voiceCard").count(),
        "cards",
        await p.locator(".messages audio").count(),
        "audio",
        ids.size,
        "unique",
        count,
        "responses",
        bytes,
        "bytes",
      );
      assert(
        ids.size > 0 && ids.size < 18,
        "only nearby clips should need metadata",
      );
      assert((await p.locator(".messages .voiceCard").count()) === 48);
      const target = clips[23],
        row = p.locator("#m" + target.seq);
      assert(!ids.has(target.file));
      await row.scrollIntoViewIfNeeded();
      await row.getByText("0:08", { exact: true }).waitFor({ timeout: 5300 });
      assert(ids.has(target.file));
      await p.locator("#m" + clips.at(-1).seq).scrollIntoViewIfNeeded();
      await p.waitForTimeout(390);
      const after = count;
      await row.scrollIntoViewIfNeeded();
      await row.getByText("0:08", { exact: true }).waitFor({ timeout: 5300 });
      await p.waitForTimeout(370);
      assert.equal(count, after);
      assert(ids.size < 35, "no bulk read on scrolling");
      console.log(
        "PASS nearby metadata on demand, reused after scrolling",
        mobile ? "phone" : "desktop",
      );
      // Hold range requests open. Navigation and a return from Safari's page
      // cache must not start the backlog or leave new cards without a reader.
      const held = new Set();
      let free;
      const barrier = new Promise((resolve) => {
        free = resolve;
      });
      const block = async (route) => {
        held.add(new URL(route.request().url()).pathname);
        await barrier;
        await route.continue().catch(() => {});
      };
      await p.route("**/api/v1/file/**", block);
      const before = p.locator("#m" + clips[10].seq);
      const next = p.locator("#m" + clips[35].seq);
      try {
        await before.scrollIntoViewIfNeeded();
        for (let i = 0; i < 34 && held.size < 3; i++)
          await p.waitForTimeout(50);
        await p.waitForTimeout(185);
        assert(held.size > 0 && held.size <= 3, "reader count " + held.size);
        await p.evaluate(() =>
          dispatchEvent(
            new PageTransitionEvent("pagehide", { persisted: true }),
          ),
        );
        await p.waitForTimeout(140);
        const n = held.size;
        await next.scrollIntoViewIfNeeded();
        await p.waitForTimeout(370);
        assert.equal(held.size, n);
      } finally {
        free();
        await p.unroute("**/api/v1/file/**", block);
      }
      await p.evaluate(() =>
        dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
      );
      await next.getByText("0:08", { exact: true }).waitFor({ timeout: 6400 });
      assert(ids.has(clips[35].file));
      console.log(
        "PASS at most three in flight, suspended page and on-screen metadata after return",
      );
      await p.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
