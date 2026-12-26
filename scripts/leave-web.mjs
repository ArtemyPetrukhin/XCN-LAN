import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { start, clean, owner, Client, url } from "./fixture.mjs";
const exact = (p, name) => p.getByText(name, { exact: true });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const sheet = (p) => p.getByRole("dialog");
const action = (p, name) => button(sheet(p), name);
const row = (p, title) =>
  p.locator("aside .chat").filter({ has: exact(p, title) });
const errors = [];
const status = async (user, id) =>
  (await user.sync()).rooms.find((r) => r.id === id);
async function page(browser, user, mobile) {
  const p = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1120, height: 736 },
  });
  p.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = user.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, httpOnly: true, sameSite: "Strict", url }]);
  p.setDefaultTimeout(6800);
  await p.goto(url);
  await row(p, "Свои").waitFor();
  return p;
}
async function info(p, title) {
  await row(p, title).click({ button: "right" });
  await sheet(p).locator(".chatProfileHead h2").waitFor();
}
async function snap(p, name) {
  await p.waitForTimeout(210);
  const overflow = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".sheet,.chatProfileHead,.candidates,.leaveGroup,.groupFooter",
      ),
    ]
      .filter((n) => n.scrollWidth > n.clientWidth + 1)
      .map((n) => n.className),
  );
  assert.deepEqual(overflow, [], "layout overflow at " + name);
  assert(
    await p
      .locator(".sheet .groupFooter")
      .evaluate(
        (n) =>
          n.getBoundingClientRect().bottom <=
          n.closest(".sheet").getBoundingClientRect().bottom + 1,
      ),
    "clipped footer " + name,
  );
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
}
let chrome, safari;
try {
  await start();
  const a = await new Client().join("Катя", "katya");
  const linked = await new Client().join("", "katya", true, a);
  const b = await new Client().join("Виктор", "viktor");
  const d = await new Client().join("Игорь", "igor");
  const guests = [];
  for (const [name, nick] of [
    ["Света", "sveta"],
    ["Наташа", "natasha"],
    ["Андрей", "andrey"],
    ["Ваня", "vanya"],
  ])
    guests.push(await new Client().join(name, nick));
  const title = "Свои";
  const id = (
    await a.api("chat", {
      title,
      ids: [b.uid, d.uid, owner.uid, ...guests.map((g) => g.uid)],
    })
  ).id;
  const old = await b.send("Мы на месте", id);
  const direct = (await a.api("chat", { ids: [b.uid] })).id;
  await a.send("Секрет", direct);
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  const desk = await page(chrome, linked, false),
    phone = await page(safari, a, true),
    other = await page(chrome, b, false);
  const open = async (p) => {
    await info(p, title);
    await action(p, "Выйти из группы").click();
    await sheet(p).locator(".leaveGroup").waitFor();
  };
  const pass = (p) => action(p, "Передать права и выйти");
  const choose = (p, who) =>
    sheet(p).locator(".candidates button").filter({ hasText: who });
  await info(desk, "Виктор");
  assert.equal(await action(desk, "Выйти из группы").count(), 0);
  await desk.keyboard.press("Escape");
  await info(desk, (await status(a, "general")).title);
  assert.equal(await action(desk, "Выйти из группы").count(), 0);
  await desk.keyboard.press("Escape");
  await open(other);
  await snap(other, "desktop-leave-confirm");
  await action(other, "Отмена").click();
  await action(other, "Выйти из группы").waitFor();
  await other.keyboard.press("Escape");
  assert(await status(b, id));
  console.log(
    "PASS no leave action for direct or mandatory chats, ordinary member cancels and keeps access",
  );
  await row(desk, title).click();
  await exact(desk, "Мы на месте").waitFor();
  await desk.locator("header .identity").click();
  await action(desk, "Выйти из группы").click();
  await open(phone);
  assert(await pass(phone).isDisabled());
  await snap(phone, "phone-leave");
  await snap(desk, "desktop-leave");
  await phone.setViewportSize({ width: 320, height: 458 });
  await snap(phone, "phone-short-leave");
  await phone.setViewportSize({ width: 320, height: 568 });
  const input = sheet(phone).getByLabel("Найти участника");
  await input.fill("@ViKTor");
  assert.equal(await sheet(phone).locator(".candidates button").count(), 1);
  await choose(phone, "Виктор").click();
  await input.fill("нет такого");
  assert(await pass(phone).isDisabled());
  await exact(sheet(phone), "Никого не нашли").waitFor();
  await input.fill("@viktor");
  await choose(phone, "Виктор").click();
  await choose(desk, "Виктор").focus();
  await desk.keyboard.press("Space");
  assert(await pass(phone).isEnabled());
  assert(await pass(desk).isEnabled());
  await a.api("member", { room: id, id: d.uid, role: "remove" });
  for (const p of [phone, desk]) {
    await action(p, "Обновить список").waitFor();
    await sheet(p).getByRole("alert").waitFor();
    assert.equal(await pass(p).count(), 0);
  }
  await snap(phone, "phone-leave-stale");
  await action(phone, "Обновить список").click();
  assert(await pass(phone).isDisabled());
  assert.equal(await choose(phone, "Игорь").count(), 0);
  let rejected = false;
  await phone.route("**/api/v1", async (route) => {
    if (!rejected && route.request().postDataJSON()?.op === "leaveGroup") {
      rejected = true;
      await route.abort("failed");
    } else await route.continue();
  });
  await choose(phone, "Виктор").click();
  await pass(phone).click();
  await sheet(phone).getByRole("alert").waitFor();
  assert(await status(a, id));
  assert.equal((await status(b, id)).role, "member");
  assert.equal(
    await choose(phone, "Виктор").getAttribute("aria-pressed"),
    "true",
  );
  await snap(phone, "phone-leave-retry");
  await pass(phone).click();
  for (const p of [desk, phone]) {
    await sheet(p).waitFor({ state: "detached" });
    await row(p, title).waitFor({ state: "detached" });
    await exact(p, "Мы на месте").waitFor({ state: "detached" });
  }
  assert(!(await status(a, id)));
  assert.equal((await status(b, id)).role, "admin");
  assert((await b.sync()).messages.some((m) => m.seq === old.seq));
  console.log(
    "PASS keyboard selection, @nick search, stale roster, retry, atomic transfer, chat disappears on linked screens",
  );
  await b.api("member", { room: id, id: a.uid, role: "member" });
  await row(phone, title).click();
  await exact(phone, "Мы на месте").waitFor();
  await phone.locator("header .identity").click();
  await action(phone, "Выйти из группы").click();
  await action(phone, "Выйти").waitFor();
  await snap(phone, "phone-leave-confirm");
  await action(phone, "Выйти").click();
  await sheet(phone).waitFor({ state: "detached" });
  await row(phone, title).waitFor({ state: "detached" });
  assert(!(await status(a, id)));
  assert(await status(b, id));
  for (const user of [...guests, owner])
    await b.api("member", { room: id, id: user.uid, role: "remove" });
  await info(other, title);
  await exact(sheet(other), "Участники · 1").waitFor();
  assert.equal(await action(other, "Выйти из группы").count(), 0);
  await action(other, "В архив").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS mobile rejoin restores messages, leave as member, final user can archive",
  );
} finally {
  await Promise.all([chrome?.close(), safari?.close()]);
  await clean();
}
