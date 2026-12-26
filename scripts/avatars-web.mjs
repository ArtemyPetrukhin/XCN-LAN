import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { Client, start, owner, clean, url, node } from "./fixture.mjs";
const image = async (name) =>
  "data:image/jpeg;base64," +
  Buffer.from(
    await (await fetch(url + "/preview-wall-" + name + ".jpg")).arrayBuffer(),
  ).toString("base64");
async function run(browser, mobile) {
  const name = mobile ? "phone" : "desktop",
    me = await new Client().join("Юля", "yulia_" + name),
    linked = await new Client().join("", "yulia_" + name, true, me);
  const [first, second, third] = await Promise.all(
    ["chrome", "sumi", "grove"].map(image),
  );
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1120, height: 720 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(6900);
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
    samples = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const set = async (value) => linked.api("prefs", { key: "avatar", value });
  let hold,
    paused = false;
  await page.route("**/api/v1", async (route) => {
    const body = route.request().postDataJSON();
    if (body.op !== "sync") return route.continue();
    try {
      const response = await route.fetch();
      const snap = await response.json();
      if (snap.users) {
        samples.push({
          known: Object.keys(body.knownAvatars || {}).length,
          images: snap.users.filter((u) => u.avatar).length,
          self: snap.users.find((u) => u.id === me.uid)?.avatarVersion,
          double: !!snap.settings.avatar,
        });
      }
      if (hold) {
        const promise = hold;
        hold = null;
        paused = true;
        await promise;
      }
      await route.fulfill({ response });
    } catch (e) {
      if (
        !page.isClosed() &&
        !/closed|cancel|aborted|disposed/i.test(e.message)
      )
        errors.push(e.message);
    }
  });
  const element = page.locator(".detail .avatar");
  const check = async (data) => {
    await page.waitForFunction((src) => {
      const pic = document.querySelector(".detail .avatar img");
      return src
        ? pic?.src === src && pic.complete && pic.naturalWidth > 0
        : !pic &&
            document.querySelector(".detail .avatar")?.textContent === "Ю";
    }, data);
  };
  const open = async () => {
    await page.goto(url);
    await page.locator("nav").getByText("Настройки", { exact: true }).click();
    await page.locator(".row.profile").click();
    await element.waitFor();
  };
  const get = async () =>
    (await me.sync()).users.find((u) => u.id === me.uid).avatar;
  const wait = async (test) => {
    for (let i = 0; i < 100; i++) {
      if (await test()) return;
      await page.waitForTimeout(50);
    }
    assert.fail(
      "timeout for profile sync " + JSON.stringify(samples.slice(-5)),
    );
  };
  try {
    await set(first);
    await open();
    await check(first);
    assert(samples.some((x) => !x.known && x.images >= 1));
    await wait(() => samples.some((x) => x.known && !x.images));
    const last = samples.length;
    for (let i = 0; i < 3; i++) {
      const start = samples.length;
      await owner.send(name + " " + i);
      await wait(() => samples.length > start);
      await check(first);
    }
    assert(
      samples
        .slice(last)
        .every((x) => x.known && !x.images && x.self && !x.double),
    );
    await set(second);
    await check(second);
    await wait(() =>
      samples.slice(last).some((x) => x.known && x.images === 1),
    );
    assert(!samples.some((x) => x.double));
    console.log(
      "PASS",
      name,
      "cold avatar, no repeated profile images on idle and live messages, linked-device update",
    );
    await set("");
    await check("");
    await set(third);
    await check(third);
    const count = samples.length;
    await open();
    await check(third);
    assert(samples.slice(count).some((x) => !x.known && x.images));
    await element.waitFor();
    const remove = page.getByRole("button", {
      name: "Удалить фото",
      exact: true,
    });
    await remove.click();
    await page.getByRole("button", { name: "Отмена", exact: true }).click();
    await check(third);
    assert.equal(await get(), third);
    await remove.click();
    await page.getByRole("button", { name: "Удалить", exact: true }).click();
    await wait(async () => !(await get()));
    await check("");
    assert.equal(await remove.count(), 0);
    await set(first);
    await check(first);
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + name + "-photo-profile.png",
      });
    let resume;
    hold = new Promise((r) => (resume = r));
    try {
      await owner.send("Проверка задержки");
      await wait(() => paused);
      await remove.click();
      await page.getByRole("button", { name: "Удалить", exact: true }).click();
      await wait(async () => !(await get()));
      await check("");
    } finally {
      resume();
    }
    await owner.send("После удаления");
    await wait(() => !samples.at(-1).self);
    await check("");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      name,
      "clear and restore, reload refetch, cancel and confirm deletion with stale sync delayed",
    );
  } finally {
    await page.close();
  }
}
try {
  await start();
  await owner.api("prefs", { key: "avatar", value: await image("dune") });
  for (const mobile of [false, true]) {
    const b = mobile
      ? await webkit.launch()
      : await chromium.launch({ channel: "chrome" });
    try {
      await run(b, mobile);
    } finally {
      await b.close();
    }
  }
} finally {
  await clean();
}
