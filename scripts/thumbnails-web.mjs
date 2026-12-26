import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, owner, Client, url } from "./fixture.mjs";
const privateTag = "metadata-only-in-the-original";
async function cameraPhoto(page) {
  const base = await page.evaluate(() => {
    const frame = document.createElement("canvas");
    const w = (frame.width = 1600),
      h = (frame.height = 1000);
    const ctx = frame.getContext("2d");
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const noise = (x ^ (13 * y)) & 31;
        img.data.set(
          [
            x < w / 2 ? 214 + noise : noise,
            35 + noise,
            x >= w / 2 ? 205 + noise : noise,
            255,
          ],
          4 * (y * w + x),
        );
      }
    ctx.putImageData(img, 0, 0);
    return frame.toDataURL("image/jpeg", 0.96).split(",")[1];
  });
  const jpg = Buffer.from(base, "base64");
  // EXIF orientation 6 = clockwise quarter-turn. No original supplied by users.
  const rotate = Buffer.from(
    "ffe1002245786966000049492a0008000000010012010300010000000600000000000000",
    "hex",
  );
  const comment = Buffer.from(privateTag);
  return Buffer.concat([
    jpg.subarray(0, 2),
    rotate,
    Buffer.from([255, 254, 0, comment.length + 2]),
    comment,
    jpg.subarray(2),
  ]);
}
async function test(browser, mobile) {
  const user = await new Client().join("Вика", mobile ? "v_phone" : "v_mac");
  const page = await browser.newPage({
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile
      ? { width: 375, height: 667 }
      : { width: 1240, height: 802 },
  });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const photo = await cameraPhoto(page);
  assert(photo.length > 82000);
  const room = (await owner.api("chat", { title: "Альбом", ids: [user.uid] }))
    .id;
  const file = await owner.upload(room, "Окно.jpg", photo);
  await owner.send("", room, { file });
  const [name, value] = user.headers.Cookie.split("=");
  await page
    .context()
    .addCookies([{ name, value, url, httpOnly: true, sameSite: "Strict" }]);
  const responses = [];
  page.on("response", (r) => {
    const path = new URL(r.url());
    if (path.pathname === "/api/v1/file/" + file)
      responses.push({
        size: Number(r.headers()["content-length"]),
        small: path.searchParams.has("thumb"),
      });
  });
  const check = async (image, small) => {
    await image.waitFor();
    const info = await image.evaluate(async (img) => {
      await img.decode();
      const c = document.createElement("canvas");
      c.width = c.height = 20;
      const context = c.getContext("2d");
      const pixel = (y) => Array.from(context.getImageData(10, y, 1, 1).data);
      // WebKit may settle decode() before the large, EXIF-rotated bitmap
      // reaches the canvas. Wait for painted, opaque pixels at both ends.
      for (let retry = 0; retry < 45; retry++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        context.drawImage(img, 0, 0, 20, 20);
        if (pixel(3)[3] === 255 && pixel(16)[3] === 255) break;
      }
      return {
        file: img.src,
        width: img.naturalWidth,
        height: img.naturalHeight,
        top: pixel(3),
        bottom: pixel(16),
      };
    });
    assert(
      info.top[0] > 185 &&
        info.top[2] < 65 &&
        info.bottom[2] > 174 &&
        info.bottom[0] < 65,
      JSON.stringify({
        width: info.width,
        height: info.height,
        top: info.top,
        bottom: info.bottom,
      }),
    );
    assert(Math.abs(info.width / info.height - 0.625) < 0.004);
    assert.equal(
      info.height,
      small && process.platform === "darwin" ? 880 : 1600,
    );
    assert.equal(new URL(info.file).searchParams.has("thumb"), small);
  };
  await page.goto(url);
  await page
    .locator("aside .chat")
    .getByText("Альбом", { exact: true })
    .click();
  const card = page.locator(".messages .photo img");
  await check(card, true);
  assert(responses.length && responses.every((r) => r.small));
  if (process.platform === "darwin") {
    assert(responses[0].size < photo.length);
    const preview = await fetch(
      url + "/api/v1/file/" + file + "?preview&thumb",
      { headers: user.headers },
    );
    assert(!Buffer.from(await preview.arrayBuffer()).includes(privateTag));
  }
  await card.click();
  const full = page.locator(".viewerCanvas img");
  await check(full, false);
  assert(responses.some((r) => !r.small && r.size === photo.length));
  await page.getByRole("button", { name: "Увеличить", exact: true }).click();
  await page.getByText("150%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await full.waitFor({ state: "hidden" });
  const original = await user.file(file);
  assert(Buffer.from(await original.arrayBuffer()).equals(photo));
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    mobile ? "phone" : "desktop",
    "oriented thumbnail, no early full download, full detail and zoom",
    responses,
  );
  await page.close();
}
try {
  await start();
  for (const phone of [false, true]) {
    const browser = await (phone
      ? webkit.launch()
      : chromium.launch({ channel: "chrome" }));
    try {
      await test(browser, phone);
    } finally {
      await browser.close();
    }
  }
} finally {
  await clean();
}
