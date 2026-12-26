// No real microphone or user audio. A synthetic MediaStream exercises each
// browser's actual encoder and player. TLS is tested in scenarios.mjs.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, clean, url, node, owner } from "./fixture.mjs";

async function syntheticMic() {
  window.Audio = class extends Audio {
    constructor(...args) {
      super(...args);
      this.muted = true;
      window.testPlayer = this;
    }
  };
  // Only in this isolated page, supply the feature flags and input normally
  // provided by a trusted browser. Do not call native getUserMedia.
  Object.defineProperty(window, "isSecureContext", { value: true });
  const devices = [];
  const requests = [];
  let final;
  const stop = MediaRecorder.prototype.stop;
  MediaRecorder.prototype.stop = function (...args) {
    if (window.micTest.deferFinal) {
      window.micTest.deferFinal = false;
      const original = this.onstop;
      this.onstop = (event) => {
        final = () => original.call(this, event);
      };
    }
    return stop.apply(this, args);
  };
  let delay = false,
    refuse = false;
  const mic = {
    async getUserMedia() {
      if (refuse) throw new DOMException("Denied", "NotAllowedError");
      const ctx = new AudioContext();
      const stream = ctx.createMediaStreamDestination();
      const tone = ctx.createOscillator();
      const volume = ctx.createGain();
      volume.gain.value = 0.04;
      tone.frequency.value = 220;
      tone.connect(volume).connect(stream);
      tone.start();
      await ctx.resume();
      devices.push({ ctx, tone, stream: stream.stream });
      if (delay) await new Promise((resolve) => requests.push(resolve));
      return stream.stream;
    },
  };
  Object.defineProperty(navigator, "mediaDevices", { value: mic });
  window.micTest = {
    get hasFinal() {
      return !!final;
    },
    finishEncoding() {
      final();
      final = undefined;
    },
    delay() {
      delay = true;
    },
    refuse() {
      refuse = true;
    },
    allow() {
      refuse = false;
    },
    release() {
      delay = false;
      requests.splice(0).forEach((r) => r());
    },
    get waiting() {
      return requests.length;
    },
    get live() {
      return devices
        .flatMap((d) => d.stream.getTracks())
        .filter((t) => t.readyState === "live").length;
    },
    cleanup() {
      this.release();
      for (const d of devices) {
        d.tone.stop();
        d.stream.getTracks().forEach((t) => t.stop());
        d.ctx.close();
      }
    },
  };
}

async function run(browser, mobile) {
  const id = mobile ? "mobile" : "desktop";
  const me = await new Client().join("Ира " + id, "ira_" + id);
  const { id: side } = await me.api("chat", {
    ids: [owner.uid],
    title: "Ещё один чат " + id,
  });
  const page = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1024, height: 690 },
  });
  page.setDefaultTimeout(6000);
  await page.context().addCookies([
    {
      name: "xcn_" + node,
      value: me.headers.Cookie.split("=")[1],
      httpOnly: true,
      sameSite: "Strict",
      url,
    },
  ]);
  const errors = [],
    uploads = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const field = page.getByPlaceholder("Сообщение", { exact: true });
  const open = async (name) => {
    if (mobile && (await btn("Назад").isVisible())) await btn("Назад").click();
    await page.locator("aside .chat").getByText(name, { exact: true }).click();
    await field.waitFor();
    await page.locator("main > .notice").waitFor({ state: "hidden" });
  };
  const toFile = (name, content) =>
    page.locator(".dialog input[type=file]").setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(content),
    });
  const shot = async (name) => {
    const overflow = await page
      .locator(".dialog, .transferBar, .voiceRecorder")
      .evaluateAll((els) =>
        els
          .filter(
            (e) =>
              e.scrollWidth > e.clientWidth + 2 ||
              e.getBoundingClientRect().right > innerWidth + 1,
          )
          .map((e) => e.className),
      );
    assert.deepEqual(overflow, []);
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + id + "-" + name + ".png",
      });
  };
  let hold,
    refuse = false;
  await page.route("**/api/v1/upload?*", async (route) => {
    uploads.push(new URL(route.request().url()).searchParams.get("room"));
    if (hold) {
      const gate = hold;
      hold = undefined;
      gate.arrived();
      await gate.done;
      if (gate.cancelled) {
        try {
          await route.abort();
        } catch (e) {
          if (!/Route is already handled/.test(e.message)) throw e;
        }
        return;
      }
    }
    if (refuse)
      return route.fulfill({
        status: 500,
        json: { error: "Место закончилось" },
      });
    await route.continue();
  });
  const delayUpload = (cancelled = false) => {
    let arrived, release;
    const started = new Promise((resolve) => {
      arrived = resolve;
    });
    const done = new Promise((resolve) => {
      release = resolve;
    });
    hold = { arrived, done, cancelled };
    return {
      release,
      started: Promise.race([
        started,
        page.waitForTimeout(3500).then(() => {
          if (hold?.done === done) throw Error("no upload");
        }),
      ]),
    };
  };
  await page.goto(url);
  await open("Общий");
  const picker = page.waitForEvent("filechooser");
  await btn("Выбрать аудиофайл").click();
  await (await picker).setFiles([]);
  assert.equal(uploads.length, 0);
  const original = "Подпись перед загрузкой " + id;
  const next = "Текст следующего сообщения " + id;
  const file = "Документ с длинным названием для проверки " + id + ".txt";
  await field.fill(original);
  const gate = delayUpload();
  try {
    await toFile(file, "Первый");
    await gate.started;
    await field.fill(next);
  } finally {
    gate.release();
  }
  await page.locator("article").filter({ hasText: file }).waitFor();
  assert.equal(
    await field.inputValue(),
    next,
    "late completion erased new text",
  );
  const uploaded = (await owner.sync()).messages.find(
    (m) => m.filename === file,
  );
  assert.equal(uploaded.text, original);
  console.log(
    "PASS",
    id,
    "plain HTTP file picker and new draft retained during upload",
  );
  const retryName = "Повтор " + id + ".txt";
  refuse = true;
  await toFile(retryName, "Второй");
  await page.getByText(/Место закончилось/).waitFor();
  await shot("upload-failed");
  const later = "Увидимся завтра " + id;
  await field.fill(later);
  refuse = false;
  await btn("Повторить загрузку").click();
  await page.locator("article").filter({ hasText: retryName }).waitFor();
  assert.equal(await field.inputValue(), later);
  assert.equal(
    (await owner.sync()).messages.find((m) => m.filename === retryName).text,
    next,
  );
  await field.fill("");
  console.log("PASS", id, "retry uses original caption, keeps later draft");
  await page.addInitScript(syntheticMic);
  await page.goto(url);
  await open("Общий");
  const warned = () =>
    page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  const startMic = btn("Голосовое");
  await page.evaluate(() => window.micTest.delay());
  await startMic.click();
  await page.waitForFunction(() => window.micTest.waiting === 1);
  await open("Ещё один чат " + id);
  await page.evaluate(() => window.micTest.release());
  await page.waitForTimeout(250);
  assert.equal(
    await page.evaluate(() => window.micTest.live),
    0,
    "microphone remained live after leaving the room",
  );
  assert.equal(uploads.length, 3);
  console.log("PASS", id, "late mic permission closes input after navigation");
  const live = () => page.evaluate(() => window.micTest.live);
  await page.evaluate(() => window.micTest.refuse());
  await startMic.click();
  await btn("Выбрать аудиофайл").waitFor();
  await btn("Отменить запись").click();
  await page.evaluate(() => window.micTest.allow());
  await startMic.click();
  await btn("Приостановить запись").waitFor();
  assert.equal(await live(), 1);
  assert(await warned());
  await btn("Отменить запись").click();
  assert.equal(await live(), 0);
  assert(!(await warned()));
  assert.equal(uploads.length, 3);
  await open("Общий");
  await startMic.click();
  await page
    .locator(".voiceRecorder")
    .getByText("0:01", { exact: true })
    .waitFor();
  await btn("Приостановить запись").click();
  await btn("Продолжить запись").waitFor();
  await shot("recording");
  await btn("Продолжить запись").click();
  await page.waitForTimeout(570);
  await btn("Остановить и прослушать").click();
  await btn("Прослушать запись").waitFor();
  assert(await warned());
  assert.equal(await live(), 0);
  assert.equal(uploads.length, 3);
  await page.locator(".voicePreview audio").evaluate((el) => {
    el.muted = true;
  });
  await btn("Прослушать запись").click();
  await page.waitForFunction(
    () => document.querySelector(".voicePreview audio").currentTime > 0.08,
  );
  await btn("Пауза прослушивания").click();
  await page
    .getByRole("slider", { name: "Перемотать запись" })
    .evaluate((input) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, "1");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await page.waitForFunction(() => {
    const audio = document.querySelector(".voicePreview audio");
    return audio.paused && Math.abs(audio.currentTime - 1) < 0.12;
  });
  await shot("preview-voice");
  await btn("Отправить запись").click();
  const card = page.locator(".messages article.own .voiceCard").last();
  await card.waitFor();
  assert.equal(uploads.length, 4);
  const posted = (await owner.sync()).messages.filter(
    (m) => m.uid === me.uid && m.mime?.startsWith("audio/"),
  );
  assert.equal(posted.length, 1);
  assert.equal(posted[0].text, "");
  console.log(
    "PASS",
    id,
    "microphone refusal, cancellation, pause, local preview, encoder and single upload",
    posted[0].mime,
  );
  await card.getByRole("button", { name: "Воспроизвести" }).click();
  await page.waitForFunction(() => window.testPlayer.currentTime > 0.06);
  await startMic.click();
  await btn("Приостановить запись").waitFor();
  assert(await page.evaluate(() => window.testPlayer.paused));
  await page.waitForTimeout(360);
  await open("Ещё один чат " + id);
  assert.equal(await live(), 0);
  assert.equal(uploads.length, 4);
  console.log(
    "PASS",
    id,
    "sent recording plays and changing rooms releases active input",
  );
  await open("Общий");
  const cancelled = delayUpload(true);
  const abandonedFile = "Не отправлять " + id + ".txt";
  try {
    await toFile(abandonedFile, "Отмена");
    await cancelled.started;
    await btn("Отменить загрузку").click();
  } finally {
    cancelled.release();
  }
  await page.locator(".transferBar").waitFor({ state: "hidden" });
  await startMic.click();
  await btn("Приостановить запись").waitFor();
  await page.waitForTimeout(930);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  await btn("Прослушать запись").waitFor();
  assert.equal(await live(), 0);
  await btn("Отменить запись").click();
  assert.equal(uploads.length, 5);
  await startMic.click();
  await btn("Приостановить запись").waitFor();
  await page.waitForTimeout(1060);
  await btn("Отправить запись").click();
  await page.locator(".messages article.own .voiceCard").nth(1).waitFor();
  assert.equal(uploads.length, 6);
  const finalMessages = (await owner.sync()).messages;
  assert.equal(
    finalMessages.filter(
      (m) => m.uid === me.uid && m.mime?.startsWith("audio/"),
    ).length,
    2,
  );
  assert(!finalMessages.some((m) => m.filename === abandonedFile));
  assert.equal(await live(), 0);
  console.log(
    "PASS",
    id,
    "cancel upload, background stops for review, direct send without review",
  );
  const encode = async () => {
    await startMic.click();
    await btn("Приостановить запись").waitFor();
    await page.waitForTimeout(950);
    await page.evaluate(() => (window.micTest.deferFinal = true));
    await btn("Отправить запись").click();
    await page.waitForFunction(() => window.micTest.hasFinal);
    assert.equal(await live(), 0);
  };
  await encode();
  await btn("Отменить загрузку").click();
  await page.evaluate(() => window.micTest.finishEncoding());
  await encode();
  await open("Ещё один чат " + id);
  await page.evaluate(() => window.micTest.finishEncoding());
  await open("Общий");
  await page.locator(".messages article.own .voiceCard").nth(2).waitFor();
  assert.equal(uploads.length, 7);
  assert.equal(
    (await owner.sync()).messages.filter(
      (m) =>
        m.uid === me.uid &&
        m.mime?.startsWith("audio/") &&
        m.room === "general",
    ).length,
    3,
  );
  console.log(
    "PASS",
    id,
    "final encoder event respects cancellation and survives leaving the chat",
  );
  await page.evaluate(() => window.micTest.cleanup());
  assert.deepEqual(errors, []);
  assert(!uploads.includes(side));
  await page.close();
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
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
