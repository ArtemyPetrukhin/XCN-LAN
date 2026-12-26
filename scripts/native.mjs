import { webkit } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const dir = mkdtempSync(tmpdir() + "/xcn-native-");
const native = spawn(process.env.XCN_WORK + "/ХСН.app/Contents/MacOS/XCN", [], {
  env: { ...process.env, XCN_QA: "1", XCN_TEST_HOME: dir },
  stdio: ["ignore", "pipe", "inherit"],
});
const done = once(native, "exit");
const lines = createInterface({ input: native.stdout });
let browser, peer, peerDone, participant, linkPage;
try {
  for await (const line of lines) {
    if (line === "PREPARE device link") {
      linkPage = await browser.newPage({
        isMobile: true,
        viewport: { width: 375, height: 667 },
      });
      linkPage.setDefaultTimeout(6600);
      await linkPage.goto(new URL("/#link/vera", participant.url()).href);
      const nickField = linkPage.getByPlaceholder("Ник", { exact: true });
      await nickField.waitFor();
      assert.equal(await nickField.inputValue(),"vera");
      await linkPage.evaluate(async () => {
        const { node } = await (await fetch("/health")).json();
        const res = await fetch("/api/v1", {
          method: "POST",
          headers: { "X-XCN": node, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "join", link: true, nick: "vera" }),
        });
        if (!res.ok) throw Error("preliminary device request " + res.status);
      });
      assert.equal(await nickField.inputValue(),"vera");
      await linkPage.getByText("Запросить привязку", { exact: true }).click();
      await linkPage.locator(".login .code").waitFor();
      continue;
    }
    if (line.startsWith("DEVICE CODE ")) {
      assert.equal(
        await linkPage.locator(".login .code").textContent(),
        line.slice("DEVICE CODE ".length),
      );
      await linkPage.locator("aside .chat").first().waitFor();
      assert.equal(new URL(linkPage.url()).hash, "");
      console.log(
        "PASS Mac confirmed WebKit device, same link challenge on both screens",
      );
      continue;
    }
    if (line === "PREPARE linked schedule") {
      const click = (label) =>
        linkPage.getByRole("button", { name: label, exact: true }).click();
      await linkPage.locator("aside .chat").getByText("Общий",{exact:true}).click();
      await click("Запланированные");
      const panel=linkPage.locator(".schedulePanel");
      assert.equal(await panel.locator(".planText").innerText(),"Термос у меня, принесу к девяти.");
      await panel.getByRole("button", {name:"Изменить",exact:true}).click();
      await panel.getByRole("textbox",{name:"Текст запланированного сообщения"}).fill("К десяти принесу термос");
      await panel.getByRole("button",{name:"1 час",exact:true}).click();
      await panel.locator(".planSave").click();
      await panel.getByText("К десяти принесу термос",{exact:true}).waitFor();
      await linkPage.goto(new URL("/",participant.url()).href);
      await linkPage.locator("aside .chat").first().waitFor();
      console.log("PASS linked WebKit edited scheduled Mac message");
      continue;
    }

    if (line === "PREPARE linked room pin") {
      const general = linkPage.locator("aside .chat").filter({
        has: linkPage.getByText("Общий", { exact: true }),
      });
      await general.locator('[aria-label="Закреплённый чат"]').waitFor();
      await linkPage.locator("nav").getByText("Настройки", { exact:true }).click();
      await linkPage.locator(".row.profile").click();
      await linkPage.waitForFunction(() => {
        const photo = document.querySelector(".detail .avatar img");
        return photo?.complete && photo.naturalWidth > 0;
      });
      await linkPage.getByRole("button", { name: "Удалить фото", exact: true }).click();
      await linkPage.getByRole("button", { name: "Удалить", exact: true }).click();
      await linkPage.locator(".detail .avatar img").waitFor({ state: "detached" });
      await linkPage.getByRole("button", { name: "Назад", exact: true }).click();
      console.log("PASS linked WebKit received Mac photo and removed it in profile");
      await linkPage.getByText("Устройства", { exact:true }).click();
      await linkPage.locator(".deviceRow.isCurrent").getByText("Рабочий браузер", { exact:true }).waitFor();
      await linkPage.goto(new URL("/", participant.url()).href);
      await general.locator('[aria-label="Закреплённый чат"]').waitFor();
      await general.click({button:"right"});
      await linkPage.getByRole("button", { name:"Открепить чат",exact:true }).click();
      await general.locator('[aria-label="Закреплённый чат"]').waitFor({state:"hidden"});
      console.log("PASS linked WebKit sees its Mac alias and pin, reloads and unpins the same group");
      await linkPage.close();
      continue;
    }
    console.log(line);
    if (
      line === "PREPARE important notifications" ||
      line === "PREPARE muted notifications"
    ) {
      await participant.evaluate(async (muted) => {
        const { node } = await (await fetch("/health")).json();
        const api = async (op, data = {}) => {
          const res = await fetch("/api/v1", {
            method: "POST",
            headers: { "X-XCN": node, "Content-Type": "application/json" },
            body: JSON.stringify({ op, ...data }),
          });
          if (!res.ok) throw Error(op + " failed " + res.status);
          return res.json();
        };
        const { rooms, messages } = await api("sync");
        const room = rooms.find(
          (r) => r.title === "Кино под открытым небом",
        ).id;
        const thread = messages.find(
          (m) => m.room === room && m.text === "Берём проектор",
        ).seq;
        let index = 0;
        const send = (text, data = {}) =>
          api("send", {
            room,
            text,
            cid: "cinema-alerts-qa-" + Number(muted) + "-" + ++index,
            ...data,
          });
        if (muted) await send("@vera, бегу", { thread });
        else {
          await send("Буду в семь");
          await send("@vera, придержи место", { thread, silent: true });
          await send("@vera, проектор нужен?", { thread });
          await send("Принесу плед");
        }
      }, line === "PREPARE muted notifications");
      continue;
    }
    if (line === "PREPARE unread threads" || line.startsWith("PREPARE incoming ")) {
      await participant.evaluate(async (signal) => {
        const { node } = await (await fetch("/health")).json();
        async function api(op, payload = {}) {
          const res = await fetch("/api/v1", {
            method: "POST",
            headers: { "X-XCN": node, "Content-Type": "application/json" },
            body: JSON.stringify({ op, ...payload }),
          });
          if (!res.ok) throw Error(op + " " + (await res.text()));
          return res.json();
        }
        const { owner, rooms } = await api("sync");
        if (signal.startsWith("PREPARE incoming ")) {
          const step = Number(signal.split(" ").at(-1));
          const title = "По дороге к морю";
          const room = step === 0
            ? (await api("chat", { title, ids: [owner] })).id
            : rooms.find((r) => r.title === title).id;
          const range = [[1, 24], [25, 26], [27, 27]][step];
          for (let n = range[0]; n <= range[1]; n++)
            await api("send", {
              room,
              text: "Остановка " + n + "\nГде встречаемся?\nУ северного выхода.",
              cid: "transcript-incoming-" + n,
            });
          return;
        }
        let { id: room } = await api("chat", {
          title: "У кассы",
          ids: [owner],
        });
        let index = 0;
        const send = (text, thread = 0) =>
          api("send", {
            room,
            text,
            cid: "cinema-schedule-qa-" + ++index,
            ...(thread ? { thread } : {}),
          });
        await send("Я на месте");
        await send("Заходите с улицы");
        await send("Занял очередь");
        room = (await api("chat", { title: "Планы на выходные", ids: [owner] })).id;
        await send("Афиша на выходные");
        await send("Суббота свободна");
        await send("@vera, забронируешь места?");
        for (let n = 1; n <= 125; n++) await send("Сеанс № " + n);
        await send("Обсудим после обеда");
        room = (await api("chat", { title: "Вечер кино", ids: [owner] })).id;
        const first = await send("Кто за комедию?");
        const second = await send("Где встречаемся?");
        await send("Я за!", first.seq);
        await send("@vera, у входа", second.seq);
        for (let n = 1; n <= 104; n++)
          await send("Вариант " + n, second.seq);
        await send("Двери открыты");
      }, line);
      continue;
    }
    if (!line.startsWith("READY ")) continue;
    const url = line.slice(6);
    peer = spawn(process.env.XCN_WORK + "/ХСН.app/Contents/MacOS/XCN", [], {
      env: {
        ...process.env,
        XCN_QA: "1",
        XCN_TEST_HOME: dir + "/peer",
        XCN_PEER: url,
      },
      stdio: ["ignore", "inherit", "inherit"],
    });
    peerDone = once(peer, "exit");
    browser = await webkit.launch();
    let id = 0;
    async function join(name, nick) {
      const p = await browser.newPage({
        isMobile: true,
        viewport: { width: 390, height: 844 },
      });
      p.setDefaultTimeout(10000);
      await p.goto(url);
      await p.getByPlaceholder("Имя").fill(name);
      await p.getByPlaceholder("Ник").fill(nick);
      await p.getByText("Продолжить").click();
      await p.locator("aside .chat").getByText("Общий", { exact: true }).click();
      return p;
    }
    let a = await join("Лев Зорин", "lev"),
      b = await join("Яна Лебедева", "yana");
    participant = a;
    async function send(p, s) {
      await p.getByPlaceholder("Сообщение", { exact: true }).fill(s);
      await p.getByRole("button", { name: "Отправить", exact: true }).click();
      await p.locator("article .body").getByText(s, { exact: true }).waitFor();
    }
    await send(a, "Проверим сеть в переговорной?");
    await send(b, "Да, я на Wi-Fi.");
    await a.locator("input[type=file]").setInputFiles(process.env.SAMPLE);
    await b.locator(".photo img").waitFor();
    await send(b, "Файл тоже пришёл.");
    for (let p of [a, b])
      await p
        .locator("article .body")
        .getByText("Отлично, связь есть!")
        .waitFor();
    console.log("PASS Mac → two WebKit sessions → Mac");
    for (let p of [a, b]) {
      await p.getByText("Когда встретимся?", { exact: true }).waitFor();
      if (p === a) await p.locator(".poll .answer").first().click();
      await p.locator(".poll .answer").nth(1).click();
      await p.locator(".poll .voteNow").click();
      await p.locator(".poll .voteNow").waitFor({ state: "hidden" });
    }
    console.log("PASS WebKit named multi-choice vote");
    const image = a.locator('img.chatSticker[src="/law-6.png"]');
    await image.waitFor({ timeout: 95000 });
    await image.evaluate((el) => el.decode());
    await a.getByRole("button", { name: "Эмодзи", exact: true }).click();
    await a.getByRole("button", { name: "Стикеры", exact: true }).click();
    await a
      .getByRole("button", { name: "Стикер · Я в звукачке", exact: true })
      .click();
    await b.locator('img.chatSticker[src="/law-5.png"]').waitFor();
    console.log(
      "PASS sticker from macOS to WebKit, another sticker from WebKit",
    );
    await a.locator(".designCard").first().waitFor({timeout:60000});
    await a.locator("article.mentioned .mentionLink").first().waitFor();
    await b.locator(".designCard").getByRole("button", {name:"Применить в этом чате"}).click();
    console.log("PASS native card → WebKit, tag highlighted on recipient");
    await b.locator(".dialog[data-motion-fx=fireflies]").waitFor({timeout:15000});
    await b.locator(".taskCard .taskRow").nth(1).locator(".taskTake").click({timeout:60000});
    await a.locator(".taskCard .taskRow").nth(1).getByText("Яна Лебедева").waitFor();
    console.log("PASS WebKit accepted a task from SwiftUI");
  }
  assert.equal((await done)[0], 0);
  assert.equal((await peerDone)[0], 0);
} finally {
  if (peer?.exitCode === null) peer.kill();
  if (browser) await browser.close();
  if (native.exitCode === null) native.kill();
  await done;
  rmSync(dir, { recursive: true, force: true });
}
