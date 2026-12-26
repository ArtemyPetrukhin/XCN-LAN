import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, url, node, Client, clean } from "./fixture.mjs";
const by = (scope, name) => scope.getByRole("button", { name, exact: true });
async function run(browser, mobile) {
  const title = mobile ? "phone" : "desktop";
  const user = await new Client().join("Нина", title + "_nina");
  const linked = await new Client().join("", title + "_nina", true, user);
  const viewport = mobile
    ? { width: 320, height: 568 }
    : { width: 1095, height: 710 };
  const p = await browser.newPage({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
  });
  p.setDefaultTimeout(7100);
  const errors = [],
    writes = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.context().addCookies([
    {
      name: "xcn_" + node,
      value: user.headers.Cookie.split("=")[1],
      url,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  let refuse = false,
    stop,
    unfreeze;
  await p.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op !== "prefs" || data.key !== "avatar") return route.continue();
    writes.push({
      key: data.key,
      version: data.previousAvatar,
      length: data.value.length,
    });
    if (refuse)
      return route.fulfill({
        status: 503,
        json: { error: "Не удалось сохранить фото" },
      });
    if (stop) {
      const gate = stop;
      stop = null;
      await gate;
    }
    await route.continue();
  });
  const dialog = p.getByRole("dialog");
  const editor = p.locator(".avatarCrop");
  const stage = editor.locator("canvas");
  const slider = editor.getByRole("slider");
  const file = p.locator(".detail input[type=file]");
  const save = by(editor, "Сохранить фото");
  const current = async () => (await linked.sync()).settings.avatar;
  const open = async (f = process.env.SAMPLE) => {
    await file.setInputFiles(f);
    await stage.waitFor();
  };
  const shot = async (label) => {
    if (process.env.SHOTS)
      await p.screenshot({
        path: process.env.SHOTS + "/" + title + "-avatar-" + label + ".png",
      });
  };
  const checkLayout = async () => {
    const check = await editor.evaluate((el) => {
      const box = el.querySelector("canvas").getBoundingClientRect();
      const actions = el.querySelector(".primary").getBoundingClientRect();
      return [
        el.scrollWidth - el.clientWidth,
        document.documentElement.scrollWidth - innerWidth,
        box.top,
        box.bottom,
        actions.bottom,
        innerHeight,
        Math.abs(box.width - box.height),
      ];
    });
    assert(
      check[0] <= 1 &&
        check[1] <= 1 &&
        check[2] >= 0 &&
        check[3] <= check[5] &&
        check[4] <= check[5] + 1 &&
        check[6] < 2,
      JSON.stringify(check),
    );
  };
  // Use pixel differences. Browser GPU readback and JPEG encoders may
  // round identical edges differently after the first canvas read.
  const sample = () =>
    stage.evaluate((c) => {
      const small = document.createElement("canvas");
      small.width = small.height = 48;
      const ctx = small.getContext("2d");
      ctx.drawImage(c, 0, 0, 48, 48);
      return Array.from(ctx.getImageData(0, 0, 48, 48).data);
    });
  const compare = (a, b, same = true) => {
    const delta =
      a.reduce((sum, channel, i) => sum + Math.abs(channel - b[i]), 0) /
      a.length;
    assert(
      same ? delta < 1 : delta > 3,
      "unexpected mean pixel difference " + delta,
    );
  };
  const expect = (asset) =>
    p.waitForFunction((src) => {
      let el = document.querySelector(".detail .avatar img");
      return el?.complete && el.naturalWidth > 0 && el.src === src;
    }, asset);
  try {
    await p.goto(url);
    await p.locator("nav").getByText("Настройки", { exact: true }).click();
    await p.locator(".row.profile").click();
    await open();
    await checkLayout();
    const automatic = await sample();
    assert.equal(
      await by(editor, "Целиком").getAttribute("aria-pressed"),
      "true",
    );
    await by(editor, "Заполнить").click();
    const center = await sample();
    await shot("fill");
    await by(editor, "Целиком").click();
    const fit = await sample();
    compare(fit, automatic);
    compare(fit, center, false);
    await checkLayout();
    assert.equal(
      await by(editor, "Целиком").getAttribute("aria-pressed"),
      "true",
    );
    await shot("fit");
    await by(editor, "Белый фон").click();
    const light = await sample();
    compare(light, fit, false);
    await by(editor, "Повернуть вправо").click();
    compare(await sample(), light, false);
    assert.equal(writes.length, 0);
    await by(editor, "Отмена").click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(writes.length, 0);
    assert.equal(await current(), undefined);
    console.log(
      "PASS",
      title,
      "no upload before save, fill and fit differ, rotate, background, cancel",
    );
    await open();
    compare(await sample(), automatic);
    await by(editor, "Заполнить").click();
    compare(await sample(), center);
    const b = await stage.boundingBox();
    let x = b.x + b.width / 2,
      y = b.y + b.height / 2;
    if (mobile) {
      await stage.evaluate((el) => {
        const fire = (type, id, x, y) => {
          const box = el.getBoundingClientRect();
          el.dispatchEvent(
            new PointerEvent("pointer" + type, {
              pointerId: id,
              pointerType: "touch",
              buttons: type === "up" ? 0 : 1,
              clientX: box.left + box.width * x,
              clientY: box.top + box.height * y,
              bubbles: true,
              cancelable: true,
            }),
          );
        };
        fire("down", 1, 0.5, 0.5);
        fire("move", 1, 0.2, 0.5);
        fire("up", 1, 0.2, 0.5);
      });
    } else {
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x - b.width * 0.31, y, { steps: 6 });
      await p.mouse.up();
    }
    compare(await sample(), center, false);
    if (mobile) {
      await stage.evaluate((el) => {
        const fire = (type, id, x) => {
          const box = el.getBoundingClientRect();
          el.dispatchEvent(
            new PointerEvent("pointer" + type, {
              pointerId: id,
              pointerType: "touch",
              buttons: type === "up" ? 0 : 1,
              clientX: box.left + box.width * x,
              clientY: box.top + box.height / 2,
              bubbles: true,
              cancelable: true,
            }),
          );
        };
        fire("down", 11, 0.4);
        fire("down", 12, 0.6);
        fire("move", 11, 0.25);
        fire("move", 12, 0.75);
        fire("up", 11, 0.25);
        fire("up", 12, 0.75);
      });
    } else {
      await slider.press("End");
    }
    await p.waitForFunction(
      () =>
        document.querySelector(".avatarCrop input[type=range]")?.valueAsNumber >
        1.5,
    );
    assert(+(await slider.inputValue()) > 1.5);
    await by(editor, "Сбросить").click();
    compare(await sample(), automatic);
    await by(editor, "Целиком").click();
    await by(editor, "Белый фон").click();
    await shot("chosen");
    refuse = true;
    await save.click();
    await editor
      .getByText(/Не удалось сохранить фото/)
      .first()
      .waitFor();
    assert.equal(await current(), undefined);
    refuse = false;
    await save.click();
    await dialog.waitFor({ state: "hidden" });
    const photo = await current();
    assert(
      photo?.startsWith("data:image/jpeg;base64,") && photo.length < 165000,
    );
    await expect(photo);
    const pixels = await p.locator(".detail .avatar img").evaluate((im) => {
      const test = document.createElement("canvas");
      test.width = test.height = im.naturalWidth;
      const ctx = test.getContext("2d");
      ctx.drawImage(im, 0, 0);
      const data = ctx.getImageData(0, 0, test.width, test.height).data;
      let width = 0,
        height = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 1] - data[i] > 25) {
          const dx = ((i / 4) % test.width) - test.width / 2,
            dy = Math.floor(i / 4 / test.width) - test.height / 2;
          width = Math.max(width, Math.abs(dx) / test.width);
          height = Math.max(height, Math.abs(dy) / test.height);
        }
      }
      return [test.width, im.naturalHeight, width, height, data[0]];
    });
    assert(
      pixels[0] === pixels[1] &&
        pixels[0] >= 256 &&
        pixels[2] > 0.38 &&
        pixels[3] < 0.13 &&
        pixels[4] > 230,
      JSON.stringify(pixels),
    );
    await shot("saved");
    const revisionWrites = writes.length;
    await by(p, "Изменить кадр").click();
    await stage.waitFor();
    assert(
      await save.isDisabled(),
      "viewing the current JPEG should not re-encode it",
    );
    await by(editor, "Увеличить").click();
    assert(await save.isEnabled());
    await by(editor, "Сбросить").click();
    assert(await save.isDisabled());
    await by(editor, "Отмена").click();
    assert.equal(writes.length, revisionWrites);
    assert.equal(await current(), photo);
    console.log(
      "PASS",
      title,
      "drag, zoom, reset, retry same crop after network error, full transparent wordmark inside saved photo",
      JSON.stringify(pixels),
    );
    await open();
    const newer =
      "data:image/jpeg;base64," +
      Buffer.from(
        await (await fetch(url + "/preview-wall-chrome.jpg")).arrayBuffer(),
      ).toString("base64");
    await linked.api("prefs", { key: "avatar", value: newer });
    const use = by(editor, "Сохранить мой вариант");
    await use.waitFor();
    assert.equal(await current(), newer);
    await checkLayout();
    assert(
      await editor.evaluate(
        (el) =>
          el.querySelector(".avatarConflict").getBoundingClientRect().bottom <=
          el.querySelector(".avatarBottom").getBoundingClientRect().top + 1,
      ),
      "crop notice covered by footer",
    );
    await shot("conflict");
    await by(editor, "Отмена").click();
    await expect(newer);
    await open();
    await by(editor, "Целиком").click();
    stop = new Promise((resolve) => (unfreeze = resolve));
    await save.click();
    for (let i = 0; i < 80 && stop; i++) await p.waitForTimeout(25);
    assert(!stop);
    await linked.api("prefs", { key: "avatar", value: photo });
    unfreeze();
    await use.waitFor();
    assert.equal(await current(), photo);
    await use.click();
    await dialog.waitFor({ state: "hidden" });
    assert.notEqual(await current(), photo);
    assert.notEqual(await current(), newer);
    const fixture = async (width, height) => {
      const buffer = await p.evaluate(
        ([w, h]) => {
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const g = canvas.getContext("2d");
          for (let i = 0; i < 4; i++) {
            g.fillStyle = ["#D33E4C", "#2AD898", "#384CFF", "#FFCD53"][i];
            g.fillRect(
              ((i % 2) * w) / 2,
              (Math.floor(i / 2) * h) / 2,
              w / 2,
              h / 2,
            );
          }
          return canvas.toDataURL("image/png").split(",")[1];
        },
        [width, height],
      );
      return {
        name: "тест.png",
        mimeType: "image/png",
        buffer: Buffer.from(buffer, "base64"),
      };
    };
    await linked.api("prefs", { key: "theme", value: 0 });
    await p.waitForFunction(
      () => document.documentElement.dataset.theme === "light",
    );
    const startUploads = writes.length;
    await open(await fixture(500, 380));
    const colorAt = async (x, y) =>
      stage.evaluate(
        (canvas, [x, y]) =>
          Array.from(
            canvas.getContext("2d").getImageData(x, y, 1, 1).data,
          ).slice(0, 3),
        [x, y],
      );
    const closeButton = by(dialog, "Закрыть");
    assert.equal(
      await by(editor, "Заполнить").getAttribute("aria-pressed"),
      "true",
    );
    const before = await sample();
    const normal = await colorAt(180, 180);
    assert(normal[0] > 180 && normal[2] < 100, "upper left quarter is red");
    await stage.press("Shift+ArrowRight");
    compare(await sample(), before, false);
    await by(editor, "Сбросить").click();
    await by(editor, "Повернуть вправо").click();
    const turned = await colorAt(540, 180);
    assert(turned[0] > 180 && turned[2] < 100, "image rotates clockwise");
    await shot("light");
    if (mobile) {
      await p.setViewportSize({ width: 568, height: 320 });
      await shot("landscape");
      await checkLayout();
      await by(editor, "Повернуть вправо").click();
      await closeButton.click();
      await p.setViewportSize(viewport);
    } else {
      await p.keyboard.press("Escape");
    }
    await editor.waitFor({ state: "hidden" });
    await open(await fixture(110, 390));
    assert.equal(
      await by(editor, "Целиком").getAttribute("aria-pressed"),
      "true",
    );
    await checkLayout();
    await by(editor, "Отмена").click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(writes.length, startUploads);
    console.log(
      "PASS",
      title,
      "normal and tall portraits, light theme, keyboard, clockwise, close cancels without upload",
    );
    await file.setInputFiles({
      name: "данные.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("not a photo"),
    });
    await p
      .getByText(/Не удалось открыть фото/)
      .first()
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      title,
      "same file selected twice, linked edit, delayed save rejected, explicit overwrite, broken image",
    );
    await open();
    const finalWrites = writes.length;
    await linked.api("revoke", { id: user.device });
    await p.locator(".login").waitFor();
    await dialog.waitFor({ state: "detached" });
    assert.equal(writes.length, finalWrites);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      title,
      "revoke while editing clears the crop without another upload",
    );
  } finally {
    unfreeze?.();
    await p.close();
  }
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
