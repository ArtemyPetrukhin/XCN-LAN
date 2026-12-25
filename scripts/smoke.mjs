import {
  start,
  stop,
  clean,
  owner,
  cfg,
  dir,
  Client,
  url,
  ip,
  node,
} from "./fixture.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
const support = dir + "/Library/Application Support/ХСН",
  storage = support + "/Space";
mkdirSync(storage, { recursive: true });
const env = { ...process.env, CFFIXED_USER_HOME: dir, HOME: dir };
const launch = () =>
  spawn(process.env.MAC_BIN, [], {
    cwd: dir,
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
let app;
try {
  app = launch();
  await pause(1700);
  assert.equal(app.exitCode, null);
  let exited = once(app, "exit");
  app.kill();
  await exited;
  console.log("PASS fresh launch from external copy");
  await start({ ...cfg, dir: storage });
  const client = await new Client().join("Софья", "sofia");
  const room = "general";
  await stop();
  const adapter = Object.keys(networkInterfaces()).find((k) =>
    networkInterfaces()[k].some((x) => x.address === ip),
  );
  writeFileSync(
    support + "/host.json",
    JSON.stringify({ adapter, pilot: true, port: cfg.port, node }),
  );
  writeFileSync(support + "/connection.json", JSON.stringify({ host: true }));
  app = launch();
  let online = false;
  for (let i = 0; i < 60; i++) {
    await pause(200);
    try {
      let r = await fetch(url + "/health");
      if ((await r.json()).node === node) {
        online = true;
        break;
      }
    } catch {}
  }
  assert(online, "copy did not restart server");
  let html = await (await fetch(url)).text();
  let asset = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  assert.equal((await fetch(url + asset)).status, 200);
  for(const name of ["sumi","chrome","grove","dune"]){
    const filename="wall-"+name+".jpg";
    const response=await fetch(url+"/"+filename);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("content-type"),"image/jpeg");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync(process.env.STICKERS+"/../wallpapers/"+filename))
  }
  console.log("PASS embedded production web serves 4 original wallpaper files");
  const catalog = JSON.parse(readFileSync("sticker-packs.json", "utf8"));
  assert.deepEqual(
    await (await fetch(url + "/sticker-packs.json")).json(),
    catalog,
  );
  for (const { id, labels } of catalog) {
    for (let i = 1; i <= labels.length; i++) {
      const fileName = "/" + id + "-" + i + ".png";
      const png = await fetch(url + fileName);
      assert.equal(png.status, 200);
      assert.equal(png.headers.get("content-type"), "image/png");
      assert.deepEqual(
        Buffer.from(await png.arrayBuffer()),
        readFileSync(process.env.STICKERS + fileName),
      );
    }
    const stickerID = id + "-8";
    const sticker = await client.send("", room, { sticker: stickerID });
    const received = (await client.sync()).messages.find(
      (m) => m.seq === sticker.seq,
    );
    assert.equal(received.sticker, stickerID);
    assert.equal(received.text, "Стикер · " + labels[7]);
  }
  console.log(
    "PASS 18 embedded PNGs and both sticker packs from release helper",
  );
  const file = await client.upload(room, "проверка.txt", "file");
  await client.connect();
  const { seq } = await client.send("Тест из копии", room, { file });
  let ack = false;
  for (let i = 0; i < 50; i++) {
    await pause(150);
    let state = await client.sync();
    if (
      state.rooms
        .find((r) => r.id === room)
        .people.find((u) => u.uid === state.owner).got >= seq
    ) {
      ack = true;
      break;
    }
  }
  assert(ack, "Mac did not acknowledge");
  assert.equal(await (await client.file(file)).text(), "file");
  client.ws.close();
  console.log(
    "PASS restored launch, embedded website, auth, file, WebSocket and receipt from copied Mac app",
  );
  exited = once(app, "exit");
  app.kill();
  await exited;
  await pause(1200);
  await assert.rejects(
    fetch(url + "/health", { signal: AbortSignal.timeout(2000) }),
  );
  console.log("PASS helper exited with parent");
} finally {
  if (app?.exitCode === null && !app.signalCode) app.kill();
  await clean();
}
