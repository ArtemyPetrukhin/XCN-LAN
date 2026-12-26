import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Client, start, stop, clean, cfg, dir } from "./fixture.mjs";
try {
  await start();
  const a = await new Client().join("Иван", "van");
  const b = await new Client().join("", "van", true, a);
  const current = async (user = b) => (await user.sync()).settings.folders;
  const edit = (user, action, id, fields = {}, status = 200) =>
    user.api("folder", { action, id, ...fields }, status);
  const put = (user, value, base, status) =>
    edit(user, "save", value.id, { value, base }, status);
  const setList = (value, status) =>
    a.api("prefs", { key: "folders", value }, status);
  const defaults = await current();
  assert.deepEqual(
    defaults.map((f) => f.id),
    ["all", "private", "work", "family"],
  );
  await setList([]);
  assert.deepEqual(await current(), defaults);
  await setList([{ title: "Из прежней версии" }]);
  assert.equal((await current())[0].id, "all");
  await setList(defaults);
  const [all, priv, work, family] = defaults;
  for (const value of [
    "нет",
    [null],
    [{ title: " " }],
    [{ title: "х".repeat(65) }],
    [work, work],
    ...[
      { ids: {} },
      { ids: [{}] },
      { sort: -1 },
      { sort: 2.5 },
      { color: "#gg0000" },
      { hide: 3 },
      { id: "new" },
    ].map((v) => [{ ...work, ...v }]),
  ])
    await setList(value, 400);
  await a.api("prefs", { key: "accent", value: "#zzzzzz" }, 400);
  assert.deepEqual(await current(), defaults);
  console.log(
    "PASS folder defaults, compatibility, invalid data and atomic rejection",
  );
  const w = { ...work, title: "Клиенты", ids: ["general"] };
  const f = { ...family, title: "Друзья", hide: true };
  await Promise.all([put(a, w, work), put(b, f, family)]);
  assert.deepEqual(await current(), [all, priv, w, f]);
  const copy = { ...w, id: crypto.randomUUID(), title: "Вечер" };
  await put(a, copy);
  await put(b, copy);
  await put(a, { ...copy, title: "Другое имя" }, undefined, 409);
  await put(a, { ...work, title: "Конфликт" }, work, 409);
  await edit(b, "remove", "work", { base: work }, 409);
  await edit(a, "move", "family", { target: "all" });
  assert.deepEqual(await current(), [f, all, priv, w, copy]);
  await edit(b, "remove", "family", { base: f });
  await edit(a, "remove", "family", { base: f });
  await put(a, f, f, 409);
  await edit(a, "move", "work", { target: "family" }, 409);
  await edit(a, "remove", "all", { base: all }, 400);
  assert.deepEqual(await current(), [all, priv, w, copy]);
  console.log(
    "PASS concurrent changes to separate folders, conflicts, move, delete and retry",
  );
  await stop();
  await start({ ...cfg, create: false });
  assert.deepEqual(await current(a), [all, priv, w, copy]);
  // Only in this suite's disposable, stopped fixture. Older builds accepted
  // mixed structures. Reading them should neither crash a client nor mutate disk.
  await stop();
  const legacy = JSON.stringify({
    folders: [
      {
        id: "work",
        title: "Учёба",
        ids: "general",
        hide: "false",
        color: "bad",
        sort: 20,
      },
      { id: "work", title: "Планы", ids: ["general", false, "general"] },
      { title: "Звонки" },
    ],
  });
  const sql = (query) =>
    execFileSync("/usr/bin/sqlite3", [dir + "/space.db", query], {
      encoding: "utf8",
    }).trim();
  sql("UPDATE users SET settings='" + legacy + "' WHERE id='" + a.uid + "'");
  await start({ ...cfg, create: false });
  const fixed = await current();
  assert.equal(fixed.length, 3);
  assert.equal(new Set(fixed.map((f) => f.id)).size, 3);
  assert(fixed.some((f) => f.id === "all"));
  assert.equal(fixed[0].hide, false);
  assert.equal(fixed[0].sort, 0);
  assert.deepEqual(fixed[0].ids, []);
  assert.deepEqual(fixed[1].ids, ["general"]);
  assert.deepEqual(await current(a), fixed);
  await stop();
  assert.equal(
    sql("SELECT settings FROM users WHERE id='" + a.uid + "'"),
    legacy,
  );
  console.log(
    "PASS saved order across restart, legacy recovery leaves original database unchanged",
  );
} finally {
  await clean();
}
