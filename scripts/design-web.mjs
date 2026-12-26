// Integration with a private fixture. XCN_SERVER is the helper containing the built site.
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { start, clean, cfg, Client, owner, url } from "./fixture.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const exact = (scope, value) => scope.getByText(value, { exact: true });
const dialog = (p) => p.getByRole("dialog");
const field = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const join = async (browser, client, mobile) => {
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 812 },
  });
  page.setDefaultTimeout(7000);
  page.on("pageerror", (err) => {
    console.error(err);
    errors.push(err.message);
  });
  const cookie = client.headers.Cookie;
  await page.context().addCookies([
    {
      url,
      name: cookie.split("=")[0],
      value: cookie.slice(cookie.indexOf("=") + 1),
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(url);
  await exact(page, "Общий").waitFor();
  return page;
};
async function inspect(page, name) {
  await page.waitForTimeout(260);
  const overflow = await page.evaluate(() => {
    const list = [
      document.body,
      ...document.querySelectorAll(
        ".sheet,.designSettings,.motionChoices,.designCard,.designStage,.mentionChoices,.messages",
      ),
    ];
    return list
      .filter(
        (el) =>
          el.scrollWidth - el.clientWidth > 2 ||
          el.getBoundingClientRect().right > innerWidth + 1,
      )
      .map((x) => x.className);
  });
  assert.deepEqual(overflow, [], name + " horizontal overflow");
  if (await dialog(page).count()) {
    const box = await dialog(page).boundingBox();
    assert(
      box.y >= -1 && box.y + box.height <= page.viewportSize().height + 1,
      name + " clipped",
    );
  }
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
}
const noMotion = { kind: "none", speed: 2, amount: 6, interact: true };
async function motionFrames(scope, kind) {
  const layer = scope.locator(
    '.liveWallpaper[data-motion-kind="' + kind + '"]',
  );
  const canvas = layer.locator("canvas[data-frame]");
  await canvas.waitFor();
  const sampled = await canvas.evaluate(async (canvas) => {
    const source = canvas.getContext("2d");
    const pixels = () =>
      source.getImageData(0, 0, canvas.width, canvas.height).data;
    const initial = canvas.dataset.frame;
    const first = pixels();
    for (let i = 0; i < 14; i++) {
      await new Promise((resolve) => setTimeout(resolve, 140));
      if (canvas.dataset.frame === initial) continue;
      const now = pixels();
      let changed = 0,
        visible = 0;
      for (let idx = 3; idx < first.length; idx += 4) {
        if (first[idx] !== now[idx]) changed++;
        if (now[idx]) visible++;
      }
      if (changed > 10 && visible > 10)
        return { initial, frame: canvas.dataset.frame, changed, visible };
    }
    return null;
  });
  assert(sampled, kind + " canvas did not paint distinct Remotion frames");
  assert.equal(
    await layer.evaluate((el) => getComputedStyle(el).pointerEvents),
    "none",
  );
}
async function reduced(page, kind) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".liveWallpaper canvas").waitFor({ state: "detached" });
  assert.equal(
    await page.locator(".dialog").getAttribute("data-motion-fx"),
    kind,
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await motionFrames(page.locator(".dialog"), kind);
}
async function persisted(client, room, expected) {
  expected = { motionFX: noMotion, ...expected };
  for (let i = 0; i < 30; i++) {
    const style = (await client.sync()).settings.chatStyle?.rooms?.[room];
    if (
      style?.pattern === expected.pattern &&
      style?.ink === expected.ink &&
      style?.motionFX?.kind === expected.motionFX.kind &&
      style?.motionFX?.amount === expected.motionFX.amount
    ) {
      assert.deepEqual(style, expected);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("Design not persisted");
}
const errors = [];
let chrome, safari, desktop, phone;
try {
  await start({ ...cfg, port: +process.env.XCN_PORT || 18887 });
  const first = await new Client().join("Мира Соколова", "mira");
  const second = await new Client().join("Лев Зорин", "lev");
  const third = await new Client().join("Анна Новикова", "anna");
  const title = "Пресс-служба";
  const { id } = await first.api("chat", {
    title,
    ids: [second.uid, third.uid],
  });
  await second.send("Когда встречаемся?", id);
  await third.send("@mira, выберешь тему для чата?", id);
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  desktop = await join(chrome, first, false);
  phone = await join(safari, second, true);
  await desktop.locator(".chat .mentionBadge").waitFor();
  for (const p of [desktop, phone]) {
    await exact(p, title).click();
    await field(p).waitFor();
  }
  await desktop.locator("article.mentioned .mentionLink").waitFor();
  await desktop.locator(".chat .mentionBadge").waitFor({ state: "hidden" });
  const input = field(desktop),
    options = desktop.locator(".mentionChoices [role=option]");
  await input.fill("@");
  await options.first().waitFor();
  assert.equal(await options.count(), 2);
  assert.equal(await options.filter({ hasText: "@vera" }).count(), 0);
  await input.press("ArrowDown");
  assert.equal(await options.nth(1).getAttribute("aria-selected"), "true");
  await input.press("ArrowUp");
  assert.equal(await options.first().getAttribute("aria-selected"), "true");
  await inspect(desktop, "web-mentions");
  await input.press("Escape");
  await desktop.locator(".mentionChoices").waitFor({ state: "hidden" });
  await input.fill("@an");
  await input.press("Tab");
  assert.equal(await input.inputValue(), "@anna ");
  await input.fill("Спасибо, @зор");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "Спасибо, @lev ");
  await button(desktop, "Отправить").click();
  await phone.locator("article.mentioned .mentionLink").waitFor();
  const tagged = (await second.sync()).messages.find(
    (m) => m.room === id && m.uid === first.uid,
  );
  assert.deepEqual(tagged.mentions, [second.uid]);
  await exact(phone.locator(".mentionLink"), "@mira").click();
  await button(dialog(phone), "Написать").waitFor();
  await button(dialog(phone), "Закрыть").click();
  await field(phone).fill("@");
  await phone.locator(".mentionChoices").waitFor();
  await inspect(phone, "ios-mentions");
  await phone
    .locator(".mentionChoices [role=option]")
    .filter({ hasText: "@mira" })
    .tap();
  assert.equal(await field(phone).inputValue(), "@mira ");
  await field(phone).fill("");
  console.log(
    "Mention membership, badge, profile, keys, tap and delivery passed",
  );

  const mine = desktop.locator("article.own").last();
  assert.equal(await mine.locator('button[aria-label="Действия"]').count(), 0);
  await mine.locator(".bubble").click({ button: "right" });
  await exact(dialog(desktop), "Изменить").waitFor();
  await inspect(desktop, "web-context");
  await desktop.keyboard.press("Escape");
  await mine.press("Shift+F10");
  await exact(dialog(desktop), "Ответить").waitFor();
  await desktop.keyboard.press("Escape");
  // WebKit's Playwright touchscreen has no timed press. Exercise XCN's actual
  // long-press timer with a synthetic touchstart/end on the rendered bubble.
  const bubble = phone.locator("article.mentioned .bubble").last();
  const touch = (kind) =>
    bubble.evaluate(
      (el, event) =>
        el.dispatchEvent(new Event(event, { bubbles: true, cancelable: true })),
      kind,
    );
  await touch("touchstart");
  await exact(dialog(phone), "Ответить").waitFor();
  await touch("touchend");
  await inspect(phone, "ios-context");
  await exact(dialog(phone), "🔥").click();
  await desktop.locator(".react").waitFor();
  console.log("Desktop context menu, Shift+F10 and WebKit touch events passed");

  await input.fill("Сохранённый черновик");
  await button(desktop, "Добавить").click();
  await exact(dialog(desktop), "Оформление чата").click();
  await button(dialog(desktop), "Удивить меня").click();
  for (const [name, kind, effect] of [
    ["Тушь", "sumi", "aurora"],
    ["Дюны", "dune", "dust"],
    ["Ртуть", "chrome", "silk"],
    ["Чаща", "grove", "fireflies"],
  ]) {
    await button(dialog(desktop), name).click();
    assert.equal(
      await desktop.locator(".dialog").getAttribute("data-wallpaper"),
      kind,
    );
    await desktop
      .locator(".wallChoices img")
      .evaluateAll((images) =>
        Promise.all(images.map((image) => image.decode())),
      );
    assert.equal(await desktop.locator(".wallChoices img").count(), 4);
    assert(
      await desktop
        .locator(".wallChoices img")
        .evaluateAll((nodes) =>
          nodes.every(
            (node) =>
              node.naturalWidth === 420 &&
              node.getAttribute("src").startsWith("/preview-wall-"),
          ),
        ),
    );
    const art = await desktop
      .locator(".dialog")
      .evaluate((node) => getComputedStyle(node).backgroundImage);
    assert(
      art.includes("/wall-" + kind + ".jpg") && !art.includes("/preview-wall-"),
    );
    const preview = dialog(desktop).locator(".designPreview");
    assert.equal(await preview.getAttribute("data-motion-fx"), effect);
    await motionFrames(preview, effect);
    if (kind === "chrome") await inspect(desktop, "web-wallpapers");
  }
  await button(dialog(desktop), "Готово").click();
  await motionFrames(desktop.locator(".dialog"), "fireflies");
  // The firefly scene lights a large patch around the pointer, well beyond
  // the individual particle glows. Compare coverage at the center of the layer.
  const fireflies = desktop.locator(".dialog .liveWallpaper canvas");
  const patch = await fireflies.boundingBox();
  const lit = () =>
    fireflies.evaluate((canvas) => {
      const pixels = canvas
        .getContext("2d")
        .getImageData(
          Math.floor(canvas.width / 2) - 25,
          Math.floor(canvas.height / 2) - 25,
          50,
          50,
        ).data;
      let count = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] >= 8) count++;
      return count / 2500;
    });
  await desktop.mouse.move(5, 5);
  // Closing the preview resumes at its original frame. A moving firefly
  // can briefly occupy the sample patch even with the pointer elsewhere.
  for (let i = 0; i < 30 && (await lit()) >= 0.5; i++)
    await desktop.waitForTimeout(90);
  assert((await lit()) < 0.5);
  await desktop.mouse.move(
    patch.x + patch.width / 2,
    patch.y + patch.height / 2,
  );
  for (let i = 0; i < 20 && (await lit()) < 0.8; i++)
    await desktop.waitForTimeout(90);
  assert((await lit()) >= 0.8, "Pointer response missing");
  await inspect(desktop, "web-grove");
  await reduced(desktop, "fireflies");
  console.log(
    "Four preset previews, playing canvas pixels and Chrome reduced motion passed",
  );
  await button(desktop, "Добавить").click();
  await exact(dialog(desktop), "Оформление чата").click();
  await button(dialog(desktop), "Лагуна").click();
  const live = dialog(desktop).locator(".designPreview");
  assert.equal(await live.getAttribute("data-motion-fx"), "none");
  assert.equal(await desktop.locator(".liveWallpaper").count(), 0);
  assert.equal(await live.getAttribute("data-pattern"), "waves");
  assert.equal(await live.getAttribute("data-shape"), "round");
  await inspect(desktop, "web-design");
  await button(dialog(desktop), "Отправить тему").click();
  await phone.locator(".designCard").waitFor();
  assert.equal(await input.inputValue(), "Сохранённый черновик");
  const sent = (await second.sync()).messages.find(
    (x) => x.room === id && x.uid === first.uid && x.design,
  );
  assert.deepEqual(sent.design, {
    background: "ocean",
    bubbles: "solid",
    corners: 20,
    time: true,
    density: "wide",
    pattern: "waves",
    intensity: 12,
    ink: "#51b4ff",
    shape: "round",
    font: "round",
  });
  assert.equal(sent.text, "Оформление чата");
  assert.equal(
    await phone.locator(".dialog").getAttribute("data-pattern"),
    "none",
  );
  await inspect(phone, "ios-theme");
  await button(phone.locator(".designCard"), "Применить в этом чате").click();
  await persisted(second, id, sent.design);
  assert.equal(
    await phone.locator(".dialog").getAttribute("data-pattern"),
    "waves",
  );
  await phone.locator(".identity").click();
  await exact(dialog(phone), "Оформление чата").click();
  await button(dialog(phone), "Дюны").click();
  await phone.locator(".tip").waitFor({ state: "hidden" });
  await inspect(phone, "ios-wallpapers");
  await button(dialog(phone), "Готово").click();
  await motionFrames(phone.locator(".dialog"), "dust");
  await inspect(phone, "ios-dune");
  await reduced(phone, "dust");
  await phone.locator(".identity").click();
  await exact(dialog(phone), "Оформление чата").click();
  await button(dialog(phone), "Чертёж").click();
  await button(dialog(phone), "Цвет сообщений · Синий").click();
  await dialog(phone).getByLabel("Интенсивность узора").press("ArrowRight");
  await dialog(phone)
    .locator(".designSettings")
    .evaluate((el) => (el.scrollTop = 0));
  await inspect(phone, "ios-design");
  await phone.setViewportSize({ width: 320, height: 568 });
  await inspect(phone, "ios-design-320");
  await phone.setViewportSize({ width: 390, height: 844 });
  await button(dialog(phone), "Отправить тему").click();
  const received = desktop.locator("article:not(.own) .designCard");
  await received.waitFor();
  assert.equal(
    await desktop.locator(".dialog").getAttribute("data-pattern"),
    "waves",
  );
  await inspect(desktop, "web-theme");
  const returned = (await first.sync()).messages.find(
    (x) => x.room === id && x.uid === second.uid && x.design,
  );
  assert.deepEqual(returned.design, {
    background: "graphite",
    bubbles: "tint",
    corners: 8,
    time: true,
    density: "tight",
    pattern: "grid",
    intensity: 12,
    ink: "#51b4ff",
    shape: "outline",
    font: "mono",
  });
  await button(received, "Применить в этом чате").click();
  await persisted(first, id, returned.design);
  assert.equal(
    await desktop.locator(".dialog").getAttribute("data-font"),
    "mono",
  );
  assert.equal((await third.sync()).settings.chatStyle?.rooms?.[id], undefined);
  assert(!(await owner.sync()).messages.some((x) => x.room === id));
  await desktop.locator("article.own .designCard").click({ button: "right" });
  await exact(dialog(desktop), "Ответить").waitFor();
  assert.equal(await exact(dialog(desktop), "Изменить").count(), 0);
  await desktop.keyboard.press("Escape");
  await desktop.reload();
  await exact(desktop, title).click();
  assert.equal(
    await desktop.locator(".dialog").getAttribute("data-pattern"),
    "grid",
  );
  console.log(
    "10-field designs, both directions, opt-in per-room application, sync and reload passed",
  );
  await button(desktop, "Добавить").click();
  await exact(dialog(desktop), "Оформление чата").click();
  const controls = dialog(desktop).locator(".motionControls");
  await button(dialog(desktop), "Чаща").click();
  assert.equal(
    await button(controls, "Обычно").getAttribute("aria-pressed"),
    "true",
  );
  const amount = controls.getByLabel("Насыщенность"),
    interact = controls.getByRole("switch", { name: "Отклик на курсор" });
  assert.equal(await amount.inputValue(), "6");
  assert(await interact.isChecked());
  await button(controls, "Без движения").click();
  assert.equal(await desktop.locator(".liveWallpaper").count(), 0);
  await button(controls, "Сияние").click();
  await button(controls, "Медленно").click();
  await button(controls, "Быстро").click();
  await amount.press("ArrowRight");
  await amount.press("ArrowRight");
  await interact.click();
  assert(!(await interact.isChecked()));
  await motionFrames(dialog(desktop).locator(".designPreview"), "aurora");
  await controls.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await inspect(desktop, "web-motion");
  await button(dialog(desktop), "Отправить тему").click();
  const offered = phone
    .locator(".designCard")
    .filter({ hasText: "Движение · Сияние" });
  await offered.waitFor();
  assert.equal(await offered.locator(".liveWallpaper").count(), 0);
  assert.equal(await phone.locator(".liveWallpaper").count(), 0);
  const shared = (await second.sync()).messages.find(
    (m) => m.room === id && m.design?.motionFX,
  );
  assert(shared);
  assert.equal(Object.keys(shared.design).length, 11);
  assert.deepEqual(shared.design.motionFX, {
    kind: "aurora",
    speed: 3,
    amount: 8,
    interact: false,
  });
  await button(offered, "Применить в этом чате").tap();
  await persisted(second, id, shared.design);
  await motionFrames(phone.locator(".dialog"), "aurora");
  await phone.reload();
  await exact(phone, title).click();
  await motionFrames(phone.locator(".dialog"), "aurora");
  await phone.locator(".identity").click();
  await exact(dialog(phone), "Оформление чата").click();
  const mobileControls = dialog(phone).locator(".motionControls");
  await mobileControls.evaluate((el) => el.scrollIntoView({ block: "center" }));
  assert.equal(
    await mobileControls.getByLabel("Насыщенность").inputValue(),
    "8",
  );
  assert.equal(
    await button(mobileControls, "Быстро").getAttribute("aria-pressed"),
    "true",
  );
  assert(!(await mobileControls.getByRole("switch").isChecked()));
  await inspect(phone, "ios-motion");
  await button(mobileControls, "Шёлк").tap();
  await motionFrames(dialog(phone).locator(".designPreview"), "silk");
  await button(dialog(phone), "Готово").click();
  const oldCard = phone.locator(".designCard:has([data-pattern=waves])");
  await button(oldCard, "Применить в этом чате").tap();
  await persisted(second, id, sent.design);
  assert.equal(await phone.locator(".liveWallpaper").count(), 0);
  assert.equal(
    await phone.locator(".dialog").getAttribute("data-motion-fx"),
    "none",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Motion controls, WebKit reduced motion, opt-in sharing, reload and static reset passed",
  );
} catch (err) {
  if (process.env.SHOTS)
    for (const [name, p] of [
      ["web", desktop],
      ["ios", phone],
    ])
      if (p)
        await p
          .screenshot({
            path: process.env.SHOTS + "/" + name + "-design-error.png",
          })
          .catch(() => {});
  throw err;
} finally {
  await chrome?.close();
  await safari?.close();
  await clean();
}
