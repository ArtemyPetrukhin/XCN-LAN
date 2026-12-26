import assert from "node:assert/strict";
import { start, owner, Client, url, clean } from "./fixture.mjs";
import { chromium, webkit } from "playwright";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const visible = async (p) => {
  const img = p.locator(".dialog > .personalWallpaper img");
  await img.waitFor();
  await img.evaluate((el) => el.decode());
  return img;
};
const pick = async (p, name) =>
  p.locator("aside .chat").getByText(name, { exact: true }).click();
async function stored(p) {
  return await p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const q = indexedDB.open("xcn", 1);
        q.onsuccess = () => {
          const db = q.result,
            read = db
              .transaction("account")
              .objectStore("account")
              .getAllKeys();
          read.onsuccess = () => {
            resolve(read.result.filter((key) => key[0] === "wall").length);
            db.close();
          };
          read.onerror = () => reject(read.error);
        };
        q.onerror = () => reject(q.error);
      }),
  );
}
const expectKeys = async (p, n) => {
  for (let i = 0; i < 50; i++) {
    if ((await stored(p)) === n) return;
    await p.waitForTimeout(55);
  }
  assert.equal(await stored(p), n);
};
async function test(browser, mobile, bytes) {
  const id = mobile ? "phone" : "desktop";
  const a = await new Client().join("Вика", "bg_" + id);
  const mirror = await new Client().join("", "bg_" + id, true, a);
  if (mobile) await a.api("prefs", { key: "theme", value: 0 });
  const title = "Выходные " + id;
  const room = (await owner.api("chat", { title, ids: [a.uid] })).id;
  await owner.send("Осенью здесь красиво", room);
  await a.send("И летом тоже", room);
  const ctx = await browser.newContext({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1210, height: 760 },
  });
  const [name, value] = a.headers.Cookie.split("=");
  await ctx.addCookies([
    { name, value, url, httpOnly: true, sameSite: "Strict" },
  ]);
  const [p, twin] = await Promise.all([ctx.newPage(), ctx.newPage()]);
  const requests = [],
    errors = [];
  ctx.on("request", (r) => {
    if (r.method() === "POST")
      requests.push({
        link: r.url(),
        size: r.postDataBuffer()?.length || 0,
        body: r.postData()?.slice(0, 1000),
      });
  });
  for (const page of [p, twin]) {
    page.setDefaultTimeout(7000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await pick(page, title);
  }
  const modal = p.getByRole("dialog");
  const open = async () => {
    await button(p, "Добавить").click();
    await modal.getByText("Оформление чата", { exact: true }).click();
  };
  const lib = modal.locator(".wallPicker");
  const input = lib.locator('input[type="file"]');
  const choose = async (buffer = bytes) =>
    input.setInputFiles({
      name: "Снимок-для-меня.jpg",
      mimeType: "image/jpeg",
      buffer,
    });
  const snap = async (name) => {
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + id + "-wall-" + name + ".png",
      });
  };
  const close = async () => {
    await button(modal, "Готово").click();
    await modal.waitFor({ state: "hidden" });
  };
  const slider = (name, n) =>
    lib.getByRole("slider", { name, exact: true }).evaluate((el, value) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(el, String(value));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, n);
  const active = modal.locator(".designPreview > .personalWallpaper img");
  try {
    await p.bringToFront();
    await open();
    await choose(Buffer.from("bad photo"));
    await lib.getByRole("alert").waitFor();
    await choose();
    await active.waitFor();
    await active.evaluate((img) => img.decode());
    const twinURL = await (await visible(twin)).getAttribute("src");
    await slider("Яркость фото", 73);
    await slider("Положение кадра", 34);
    await slider("Размытие", 4);
    await lib.scrollIntoViewIfNeeded();
    if (mobile)
      await lib.locator(".wallSample .personalWallpaper img").waitFor();
    await snap("edit");
    assert(
      await lib.evaluate((box) =>
        [box, ...box.querySelectorAll("button,.wallActions")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    );
    await close();
    const check = async (page) => {
      const photo = await visible(page);
      await page.waitForFunction(() => {
        const el = document.querySelector(".dialog > .personalWallpaper img");
        return (
          el?.style?.filter.includes("73%") &&
          el.style.filter.includes("4px") &&
          el.style.objectPosition.startsWith("34%")
        );
      });
      assert((await photo.getAttribute("src")).startsWith("blob:"));
    };
    await check(p);
    await check(twin);
    assert.equal(
      await (await visible(twin)).getAttribute("src"),
      twinURL,
      "adjusting must not decode the same photo again",
    );
    await snap("chat");
    await expectKeys(p, 2);
    await p.reload();
    await pick(p, title);
    await check(p);
    assert.equal((await mirror.sync()).settings.chatStyle, undefined);
    await open();
    await button(modal.locator(".designPresets"), "Атлас").click();
    await active.waitFor({ state: "detached" });
    await button(lib, "Вернуть фото").click();
    await active.waitFor();
    await button(modal, "Отправить тему").click();
    await modal.waitFor({ state: "hidden" });
    await p.locator(".designCard").waitFor();
    const sent = (await owner.sync()).messages.find(
      (m) => m.room === room && m.design,
    );
    assert(sent?.design?.background === "ocean");
    assert.equal(sent.design.motionFX.kind, "relief");
    assert(!JSON.stringify(sent).includes("brightness"));
    assert(!JSON.stringify(sent).includes("blob:"));
    assert(
      !requests.some(
        (r) =>
          r.link.includes("/upload") ||
          r.size > 10000 ||
          r.body?.includes("Снимок-для-меня") ||
          r.body?.includes("blob:") ||
          r.body?.includes("brightness"),
      ),
    );
    console.log(
      "PASS",
      id,
      "local photo, bad input, live adjustment, two tabs, reload, portable theme without private data",
    );
    await open();
    await button(lib, "Убрать фото с устройства").click();
    await button(lib, "Отмена").click();
    await active.waitFor();
    await button(lib, "Убрать фото с устройства").click();
    await button(lib, "Убрать фон").click();
    await active.waitFor({ state: "detached" });
    await expectKeys(p, 0);
    await twin.locator(".personalWallpaper").waitFor({ state: "detached" });
    await choose();
    await active.waitFor();
    await close();
    await owner.api("member", { room, id: a.uid, role: "remove" });
    await p.locator(".dialog").waitFor({ state: "detached" });
    await expectKeys(p, 0);
    await pick(p, "Общий");
    assert.equal(await p.locator(".personalWallpaper").count(), 0);
    await open();
    await choose();
    await active.waitFor();
    await close();
    await expectKeys(p, 2);
    await owner.api("revoke", { id: a.device });
    await p.locator(".login").waitFor();
    await expectKeys(p, 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "cancel, delete, membership removal, room boundaries, revocation erases local data",
    );
  } catch (e) {
    await snap("failed");
    console.error(errors);
    throw e;
  } finally {
    await ctx.close();
  }
}
let browser;
try {
  await start();
  const img = await fetch(url + "/wall-grove.jpg");
  assert(img.ok);
  const bytes = Buffer.from(await img.arrayBuffer());
  for (const mobile of [false, true]) {
    browser = mobile
      ? await webkit.launch()
      : await chromium.launch({
          channel: "chrome",
          args: ["--no-proxy-server"],
        });
    await test(browser, mobile, bytes);
    await browser.close();
  }
} finally {
  await browser?.close();
  await clean();
}
