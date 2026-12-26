import { chromium, webkit } from "playwright";
import { owner, start, clean, Client, url, node } from "./fixture.mjs";
import assert from "node:assert/strict";
function silentTrack() {
  const size = 8000 * 28 * 2;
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
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function test(browser, mobile) {
  const mode = mobile ? "phone" : "desktop";
  const guest = await new Client().join("Маша", "masha_" + mode);
  const title = "Планы на субботу";
  const room = (await owner.api("chat", { title, ids: [guest.uid] })).id;
  const add = async (thread) => {
    const file = await owner.upload(room, "Запись.wav", silentTrack());
    return owner.send("", room, { file, thread });
  };
  const first = await add();
  const p = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1120, height: 746 },
  });
  const [name, value] = guest.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  p.setDefaultTimeout(7400);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.muted = true;
      window.playing = this;
      return play.call(this);
    };
  });
  const snapshot = async (id) => {
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + mode + "-dock-" + id + ".png",
      });
  };
  const dock = p.locator(".playingDock");
  const current = (seq) => p.locator("#m" + seq);
  const select = (title) =>
    p.locator("aside .chat").getByText(title, { exact: true }).first().click();
  const source = dock.getByRole("button", { name: /^К записи/ });
  const time = () => p.evaluate(() => window.playing.currentTime);
  async function startItem(seq) {
    await button(current(seq), "Воспроизвести").click();
    await p.waitForFunction(
      () => !window.playing.paused && window.playing.currentTime > 0.08,
    );
    await source.waitFor();
  }
  try {
    await p.goto(url);
    await select(title);
    await startItem(first.seq);
    if (mobile) await button(p, "Назад").click();
    await select("Общий");
    const draft = p.locator(".compose textarea");
    await draft.fill("Оставить до вечера");
    const from = await time();
    await p.waitForFunction((t) => window.playing.currentTime > t + 0.12, from);
    await button(dock, "Пауза").click();
    const at = await time();
    await button(dock, "Вперёд на 10 секунд").click();
    assert(Math.abs((await time()) - at - 10) < 0.35);
    await button(dock, "Назад на 10 секунд").click();
    assert(Math.abs((await time()) - at) < 0.35);
    assert(await p.evaluate(() => window.playing.paused));
    assert(await dock.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    if (mobile) {
      for (const width of [320, 390, 430]) {
        await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        const [sourceWidth, seekWidth, overflow] = await dock.evaluate((e) => [
          e.querySelector(".voiceSource").clientWidth,
          e.querySelector(".voiceSeek").clientWidth,
          e.scrollWidth - e.clientWidth,
        ]);
        assert(
          sourceWidth >= 55 && seekWidth >= 108 && overflow <= 1,
          "player layout at " +
            width +
            " · " +
            [sourceWidth, seekWidth, overflow],
        );
        await snapshot("room-" + width);
      }
      await p.setViewportSize({ width: 320, height: 568 });
    }
    await snapshot("room");
    await source.click();
    await p.locator("#m" + first.seq + "[aria-current=true]").waitFor();
    assert(Math.abs((await time()) - at) < 0.35);
    await p.waitForFunction(
      (seq) => {
        const row = document.getElementById("m" + seq);
        if (!row) return false;
        const box = row.getBoundingClientRect();
        return (
          Number(getComputedStyle(row).opacity) > 0.95 &&
          box.y > 0 &&
          box.bottom < innerHeight
        );
      },
      first.seq,
      { timeout: 4500 },
    );
    const gap = await current(first.seq).evaluate((row) => {
      const name = row.querySelector(".sender"),
        body = row.querySelector(".bubble");
      return (
        body.getBoundingClientRect().top - name.getBoundingClientRect().bottom
      );
    });
    assert(gap >= 6, "focus outline must not touch the sender");
    await snapshot("source");
    await button(p, "К чату").click();
    if (mobile) await button(p, "Назад").click();
    await select("Общий");
    assert.equal(await draft.inputValue(), "Оставить до вечера");
    await owner.api("delete", { room, seq: first.seq });
    await dock.waitFor({ state: "hidden" });
    assert(await p.evaluate(() => !window.playing.getAttribute("src")));
    console.log(
      "PASS",
      mode,
      "cross-room playback, paused skip, original source, separate draft and deletion",
    );
    const root = await owner.send("Прогулка по городу", room);
    const reply = await add(root.seq);
    await p.goto(url + "/#m/" + node + "/" + reply.seq);
    await startItem(reply.seq);
    await button(p, "К чату").click();
    await source.click();
    await p.locator("#m" + reply.seq + "[aria-current=true]").waitFor();
    await p.waitForFunction(
      (seq) =>
        Number(getComputedStyle(document.getElementById("m" + seq)).opacity) >
        0.95,
      reply.seq,
      { timeout: 4500 },
    );
    await snapshot("thread");
    await owner.api("member", { room, id: guest.uid, role: "remove" });
    await dock.waitFor({ state: "hidden" });
    assert(
      await p.evaluate(
        () => window.playing.paused && !window.playing.getAttribute("src"),
      ),
    );
    assert.deepEqual(errors, []);
    console.log("PASS", mode, "exact comment and stop on lost membership");
  } catch (e) {
    console.log("visible", (await p.locator("body").innerText()).slice(0, 425));
    await snapshot("error");
    throw e;
  } finally {
    await p.close();
  }
}
try {
  await start();
  for (const mobile of [false, true]) {
    const browser = await (mobile
      ? webkit.launch()
      : chromium.launch({ channel: "chrome" }));
    try {
      await test(browser, mobile);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
