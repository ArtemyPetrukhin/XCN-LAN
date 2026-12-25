import { webkit } from "playwright";
import {
  start,
  stop,
  clean,
  owner,
  cfg,
  dir,
  Client,
  url,
  node,
} from "./fixture.mjs";
import assert from "node:assert/strict";
let browser;
try {
  await start();
  const a = await new Client().join("Рита", "rita");
  browser = await webkit.launch();
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => {
    console.error(e);
    process.exitCode = 1;
  });
  let external = [];
  await p.route("**/*", (route) => {
    let r = route.request();
    if (r.url().startsWith(url) || r.url().startsWith("data:"))
      return route.continue();
    external.push(r.url());
    return route.abort();
  });
  await p
    .context()
    .addCookies([
      {
        name: "xcn_" + node,
        value: a.headers.Cookie.split("=")[1],
        url,
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);
  await p.goto(url);
  const enter = () => p.getByText("Общий", { exact: true }).click(),
    input = p.getByPlaceholder("Сообщение", { exact: true });
  await enter();
  await input.fill("Черновик со старой вкладки");
  await p.reload();
  await enter();
  assert.equal(await input.inputValue(), "Черновик со старой вкладки");
  await stop();
  await p
    .getByText(/Нет связи/)
    .first()
    .waitFor();
  await input.fill("Пишу без связи");
  await p.getByRole("button", { name: "Отправить", exact: true }).click();
  await p
    .getByText(/В очереди/)
    .first()
    .waitFor();
  await start({ ...cfg, create: false });
  await owner.send("Сообщение после перезапуска");
  await p.locator("article .body").getByText("Пишу без связи").waitFor();
  await p
    .locator("article .body")
    .getByText("Сообщение после перезапуска")
    .waitFor();
  await p.reload();
  await enter();
  await p.locator("article .body").getByText("Пишу без связи").waitFor();
  assert.equal(
    (await owner.sync()).messages.filter((x) => x.text === "Пишу без связи")
      .length,
    1,
  );
  const r = await owner.sync();
  let upload = await a.upload(
    "general",
    "тест.png",
    await (await import("node:fs/promises")).readFile(process.env.SAMPLE),
  );
  await a.send("Картинка", "general", { file: upload });
  await p.locator(".photo img").waitFor();
  await p.locator(".photo").click();
  await p.getByRole("link", { name: "Скачать оригинал" }).waitFor();
  await p.getByRole("button", { name: "Закрыть" }).click();
  await owner.api("revoke", { id: a.device });
  await p.getByText("Продолжить").waitFor();
  assert.deepEqual(external, []);
  console.log(
    "PASS WebKit offline queue, drafts, restart, file, session revocation, no external resources",
  );
} finally {
  await browser?.close();
  await clean();
}
