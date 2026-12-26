import { chromium, webkit } from "playwright";
import { start, clean, owner, Client, url } from "./fixture.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
function wav() {
  const n = 8 * 8000 * 2,
    b = Buffer.alloc(n + 44);
  b.write("RIFF");
  b.writeUInt32LE(n + 36, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  for (let i = 44; i < b.length; i += 2)
    b.writeInt16LE(
      Math.round(200 * (Math.random() - 0.5) * Math.sin(i / 2400)),
      i,
    );
  return b;
}
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
let browser, page;
try {
  await start();
  for (const isMobile of [true, false]) {
    const nick = isMobile ? "testios" : "testmac";
    const a = await new Client().join("Вика", nick);
    const room = "general";
    const shots = [];
    await a.send("Открой обе фотографии и послушай запись");
    for (let n of [1, 2]) {
      const file = await owner.upload(
        room,
        "Фото " + n + ".png",
        readFileSync(process.env.SAMPLE),
      );
      shots.push((await owner.send("", room, { file })).seq);
    }
    const file = await a.upload(room, "Голосовое.wav", wav());
    await a.send("", room, { file });
    await a.api("logout");
    browser = isMobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    page = await browser.newPage({
      isMobile,
      hasTouch: isMobile,
      viewport: isMobile
        ? { width: 390, height: 844 }
        : { width: 1280, height: 812 },
    });
    page.setDefaultTimeout(7500);
    page.on("pageerror", (e) => {
      console.error(e);
      process.exitCode = 1;
    });
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        this.muted = true;
        window.testPlayer = this;
        return play.call(this);
      };
    });
    const shot = async (n) => {
      if (process.env.SHOTS)
        await page.screenshot({
          path:
            process.env.SHOTS +
            "/" +
            (isMobile ? "ios" : "web") +
            "-" +
            n +
            ".png",
        });
    };
    await page.goto(url);
    await click(page, "У меня есть профиль");
    await page.getByPlaceholder("Ник").fill(nick);
    await shot("access");
    await click(page, "Восстановить через организатора");
    const code = await page.locator(".code").innerText();
    const q = (await owner.sync()).tickets.find((t) => t.assisted);
    assert(q && !q.code);
    await owner.api("approve", { id: q.id, code });
    await page.getByText("Общий", { exact: true }).click();
    const image = page.locator(".messages .photo").last();
    await image.click();
    const viewer = page.locator(".photoViewer");
    await viewer.waitFor();
    await viewer.locator("img").evaluate((i) => i.decode());
    assert(
      await viewer.evaluate(
        (d) =>
          d.clientHeight >= innerHeight - 1 && d.clientWidth >= innerWidth - 1,
      ),
    );
    await click(page, "Увеличить");
    await page.getByText("150%", { exact: true }).waitFor();
    await click(page, "Предыдущее фото");
    await page.locator('.viewerCanvas img[alt="Фото 1.png"]').waitFor();
    await click(page, "Следующее фото");
    await page.locator('.viewerCanvas img[alt="Фото 2.png"]').waitFor();
    await shot("viewer");
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    const card = page.locator(".messages .voiceCard").last();
    await click(card, "Воспроизвести");
    await page.waitForFunction(() => window.testPlayer.currentTime > 0.1);
    await click(card, "Пауза");
    assert(await page.evaluate(() => window.testPlayer.paused));
    await click(card, "Скорость 1×");
    assert.equal(
      await page.evaluate(() => window.testPlayer.playbackRate),
      1.5,
    );
    await card.locator("input").evaluate((i) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(i, "500");
      i.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () => Math.abs(window.testPlayer.currentTime - 4) < 0.5,
    );
    await card.locator("i").first().waitFor();
    await shot("voice");
    await page.locator(".identity").click();
    await page.getByText("Вложения", { exact: true }).click();
    await page.locator(".photoTiles img").first().waitFor();
    await page.locator(".photoTiles .photo").first().click();
    await page.locator('.viewerCanvas img[alt="Фото 2.png"]').waitFor();
    await page.goBack();
    await viewer.waitFor({ state: "detached" });
    await page.locator(".photoTiles .photo").first().click();
    await click(page, "Предыдущее фото");
    await page.locator('.viewerCanvas img[alt="Фото 1.png"]').waitFor();
    await owner.api("delete", { room, seq: shots[0] });
    await viewer.waitFor({ state: "detached" });
    await page
      .locator(".photoTiles .photo")
      .nth(1)
      .waitFor({ state: "detached" });
    assert.equal(await page.locator(".photoTiles .photo").count(), 1);
    console.log(
      "PASS",
      nick,
      "photo gallery back and deletion of a swiped-to photo",
    );
    await click(page.locator(".roomGallery"), "Аудио");
    await page.locator(".mediaRows .voiceCard").first().waitFor();
    await shot("audio-gallery");
    await click(page, "Закрыть");
    await click(page, "Остановить аудио");
    await page.locator(".playingDock").waitFor({ state: "hidden" });
    console.log(
      "PASS " +
        (isMobile ? "WebKit" : "Chrome") +
        " host recovery with no saved code, fullscreen photo navigation/zoom/Esc, audio play/pause/1.5x/seek/real waveform and gallery",
    );
    await browser.close();
    await owner.api("delete", { room, seq: shots[1] });
  }
} catch (e) {
  if (page && !page.isClosed())
    await page.screenshot({ path: "/tmp/xcn-tools/media-error.png" });
  throw e;
} finally {
  await browser?.close();
  await clean();
}
