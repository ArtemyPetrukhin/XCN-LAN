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
let browser, peer, peerDone;
try {
  for await (const line of lines) {
    console.log(line);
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
      await p.getByText("Общий", { exact: true }).click();
      return p;
    }
    let a = await join("Лев Зорин", "lev"),
      b = await join("Яна Лебедева", "yana");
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
