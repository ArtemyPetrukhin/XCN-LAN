import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { owner, start, clean, Client, url } from "./fixture.mjs";

const errors = [];
const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
const row = (p, name = "Июль") =>
  p.locator("aside .chat").filter({ has: p.getByText(name, { exact: true }) });
const tab = (p) => btn(p.locator(".chatFolders"), "Позже");
const bar = (p) => p.locator(".laterBar");
const draft = (p) => p.getByPlaceholder("Сообщение", { exact: true });
const selected = (p, seq) => p.locator("#m" + seq + "[aria-current=true]");
async function page(browser, user, mobile) {
  const p = await browser.newPage({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile
      ? { width: 320, height: 568 }
      : { width: 1150, height: 752 },
  });
  p.setDefaultTimeout(5900);
  p.on("pageerror", (e) => errors.push(e.message));
  const [name, value] = user.headers.Cookie.split("=");
  await p
    .context()
    .addCookies([{ name, value, url, sameSite: "Strict", httpOnly: true }]);
  await p.goto(url);
  await row(p).waitFor();
  return p;
}
async function menu(p, seq, name, shot) {
  const el = p.locator("#m" + seq);
  await el.focus();
  await p.keyboard.press("Shift+F10");
  const panel = p.getByRole("dialog");
  const item = btn(panel, name);
  await item.waitFor();
  if (shot) {
    await snap(p, shot);
    const buttons = panel.locator(".quickReactions button");
    assert.equal(await buttons.count(), 7);
    assert(
      await buttons.evaluateAll((items) =>
        items.every(
          (button) =>
            button.offsetTop === items[0].offsetTop && button.offsetWidth >= 36,
        ),
      ),
      "the six quick reactions and expand control fit on one row",
    );
  }
  await item.click();
  await panel.waitFor({ state: "hidden" });
}
async function snap(p, name) {
  await p.waitForTimeout(175);
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
  const broken = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        ".chat,.sheet,.laterBar,.laterBar button,.jumpHeader,.chatFolders button,header",
      ),
    )
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className),
  );
  assert.deepEqual(broken, [], name);
}
let chrome, safari;
try {
  await start();
  const a = await new Client().join("Матвей", "matvey"),
    linked = await new Client().join("", "matvey", true, a);
  const id = (await owner.api("chat", { ids: [a.uid], title: "Июль" })).id;
  const room = async () => (await a.sync()).rooms.find((r) => r.id === id);
  const root = await owner.send("Куда поедем в июле?", id);
  const reply = await a.send("Поедем на Байкал", id, { thread: root.seq });
  const next = await a.send("Берём палатки", id);
  await a.api("ack", { room: id, seq: root.seq, read: true });
  const folder = {
    id: crypto.randomUUID(),
    title: "Планы",
    ids: [id],
    color: "#51b4ff",
    sort: 1,
    hide: true,
  };
  await a.api("folder", { action: "save", id: folder.id, value: folder });
  chrome = await chromium.launch({
    channel: "chrome",
    args: ["--no-proxy-server"],
  });
  safari = await webkit.launch();
  const desk = await page(chrome, a, false),
    phone = await page(safari, linked, true);
  assert.equal(await tab(phone).count(), 0);
  await row(desk).click();
  await draft(desk).fill("Куплю билеты");
  await menu(desk, root.seq, "Вернуться позже", "desktop-later-menu");
  await btn(bar(desk), "К отмеченному сообщению").waitFor();
  await tab(phone).click();
  await row(phone)
    .getByText("Вера · Куда поедем в июле?", { exact: true })
    .waitFor();
  await snap(phone, "phone-later-folder");
  await btn(phone.locator(".chatFolders"), "Планы").click();
  await row(phone).waitFor();
  assert.equal((await room()).unread, 0);
  await a.api("archive", { room: id, value: true });
  await tab(phone).waitFor({ state: "hidden" });
  await row(phone).waitFor({ state: "hidden" });
  await btn(phone, "Архив").click();
  await row(phone).locator(".laterFlag").waitFor();
  await btn(phone, "Из архива к чатам").click();
  await a.api("archive", { room: id, value: false });
  await tab(phone).click();
  console.log(
    "PASS mark keeps a read chat in focused folders, respects archive, reappears on restore",
  );
  await row(phone).click();
  await selected(phone, root.seq).waitFor();
  await snap(phone, "phone-later-jump");
  await btn(phone.locator(".jumpHeader"), "К чату").click();
  await bar(phone).waitFor();
  await draft(phone).fill("На машине?");
  await snap(phone, "phone-later-main");
  for (const [width, height] of [
    [320, 298],
    [390, 455],
    [667, 320],
  ]) {
    await phone.setViewportSize({ width, height });
    await snap(phone, "phone-later-" + width);
    const box = await bar(phone).boundingBox();
    const field = await draft(phone).boundingBox();
    assert(
      box &&
        field &&
        box.y + box.height < field.y &&
        field.y + field.height < height,
    );
  }
  await phone.setViewportSize({ width: 320, height: 568 });
  await menu(phone, root.seq, "Открыть ветку");
  await menu(phone, reply.seq, "Перенести отметку", "phone-later-relocate");
  await btn(bar(desk), "К отмеченному комментарию").waitFor();
  await btn(phone, "Назад к чату").click();
  assert.equal(await draft(phone).inputValue(), "На машине?");
  await snap(desk, "desktop-later-reply");
  await btn(bar(desk), "К отмеченному комментарию").click();
  await selected(desk, reply.seq).waitFor();
  await snap(desk, "desktop-later-thread");
  await btn(desk.locator(".jumpHeader"), "К чату").click();
  assert.equal(await draft(desk).inputValue(), "Куплю билеты");
  assert.equal((await room()).later.seq, reply.seq);
  console.log(
    "PASS linked mobile and desktop flag, computed folder, exact message, move to comment and back with drafts",
  );
  await btn(phone, "Назад").click();
  await tab(phone).waitFor();
  await tab(phone).click();
  await row(phone).click();
  await selected(phone, reply.seq).waitFor();
  await phone.goBack();
  await bar(phone).waitFor();
  await btn(phone, "Назад").click();
  await row(phone).waitFor();
  await a.api("roomPin", { room: id, mode: "pin" });
  await owner.api("edit", {
    room: id,
    seq: root.seq,
    text: "Что берём в поход?",
  });
  await a.api("edit", {
    room: id,
    seq: reply.seq,
    text: "Запишите адрес: " + "раз".repeat(60),
  });
  await bar(desk).getByText("Запишите адрес", { exact: false }).waitFor();
  await tab(phone).click();
  await snap(phone, "phone-later-pinned");
  const attempts = [];
  await desk.route("**/api/v1", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op !== "later" || data.seq !== 0) return route.continue();
    attempts.push(data);
    if (attempts.length === 1) {
      const answer = await route.fetch();
      assert.equal(answer.status(), 200);
      return route.abort("failed");
    }
    await route.continue();
  });
  await btn(bar(desk), "Снять отметку").click();
  await tab(phone).waitFor({ state: "hidden" });
  await bar(desk).waitFor({ state: "hidden" });
  assert.equal((await room()).later, undefined);
  await btn(phone.locator(".chatFolders"), "Планы").click();
  await row(phone).waitFor({ state: "hidden" });
  await btn(phone.locator(".chatFolders"), "Все").click();
  await row(phone).waitFor();
  await desk.waitForFunction(() => !document.querySelector(".laterBar"));
  for (let i = 0; i < 40 && attempts.length < 2; i++)
    await desk.waitForTimeout(20);
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  await desk.unrouteAll({ behavior: "wait" });
  assert.equal(
    await row(phone).locator('[aria-label="Закреплённый чат"]').count(),
    1,
  );
  console.log(
    "PASS return from marked discussion, preview tracks edits, clear on linked session, last tab falls back, draft intact and lost response retried",
  );
  await menu(desk, next.seq, "Вернуться позже");
  await tab(phone).waitFor();
  const old = (await room()).laterVersion;
  const previous = await a.api("later", {
    room: id,
    seq: root.seq,
    version: old,
  });
  await bar(desk).getByText("Что берём", { exact: false }).waitFor();
  await a.api("later", { room: id, seq: next.seq, version: previous.version });
  for (let i = 0; i < 107; i++) await owner.send("Короткая запись " + i, id);
  await phone.reload();
  await tab(phone).click();
  await row(phone).click();
  await selected(phone, next.seq).waitFor();
  await snap(phone, "phone-later-old");
  await a.api("delete", { room: id, seq: next.seq });
  await bar(desk).waitFor({ state: "hidden" });
  await phone.locator(".jumpHeader").getByText("К чату").click();
  assert.equal(await bar(phone).count(), 0);
  await btn(phone, "Назад").click();
  await tab(phone).waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(
    "PASS marker outside initial history after reload, disappearing on source deletion",
  );
} finally {
  await chrome?.close();
  await safari?.close();
  await clean();
}
