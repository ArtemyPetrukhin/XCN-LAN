// Usage: node scripts/owner-key.mjs /absolute/private/directory [example.up.railway.app]
// Only the public digest is printed. The first activation link remains local.
import { createHash, randomBytes } from "node:crypto";
import { isAbsolute, join, relative, resolve } from "node:path";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
const [dir, host] = process.argv.slice(2);
const project = fileURLToPath(new URL("../", import.meta.url));
if (
  !dir ||
  !isAbsolute(dir) ||
  !relative(project, dir).startsWith(
    ".." + (process.platform === "win32" ? "\\" : "/"),
  )
)
  throw Error("Выберите отдельную личную папку за пределами репозитория.");
process.umask(0o077);
if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700, recursive: true });
const folder = lstatSync(dir);
if (!folder.isDirectory() || (folder.mode & 0o077) !== 0)
  throw Error("Нужна закрытая папка с правами 0700.");
function ensureKey(filename) {
  const key = join(resolve(dir), filename);
  if (!existsSync(key))
    writeFileSync(key, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  const meta = lstatSync(key);
  if (!meta.isFile() || (meta.mode & 0o077) !== 0)
    throw Error("Проверьте права владельца ключа");
  const raw = readFileSync(key, "utf8");
  if (!/^[a-f0-9]{64}$/.test(raw)) throw Error("Проверьте ключ");
  return raw;
}
const raw = ensureKey("owner.key");
const friend =
  process.env.XCN_ISSUE_INVITE === "1"
    ? ensureKey("first-invite.key")
    : undefined;
if (host) {
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host))
    throw Error("Введите домен без схемы и пути.");
  const url = "https://" + host + "/#owner/" + raw;
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>URL</key><string>' +
    url +
    "</string></dict></plist>\n";
  const link = join(dir, "ХСН — вход владельца.webloc");
  const write = (file, data) => {
    if (
      existsSync(file) &&
      lstatSync(file).isFile() &&
      readFileSync(file, "utf8") === data
    )
      return;
    writeFileSync(file, data, { flag: "wx", mode: 0o600 });
  };
  write(link, xml);
  if (friend)
    write(
      join(dir, "Приглашение для друга.txt"),
      "https://" + host + "/#invite/" + friend + "\n",
    );
  write(
    join(dir, "Вход владельца.html"),
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta content="width=device-width,initial-scale=1" name="viewport"><meta name="referrer" content="no-referrer"><title>ХСН · Владелец</title><body style="background:#111316;color:#fafafa;font:16px/1.5 system-ui;max-width:450px;margin:15vh auto;padding:22px"><strong style="font-size:42px;color:#1ed760">ХСН</strong><h1>Первый вход</h1><p>Эта ссылка даёт права владельца. Не пересылайте этот файл и ссылку. После входа добавьте ключ в настройках устройств.</p><a style="background:#1ed760;color:#07150c;text-decoration:none;display:block;text-align:center;padding:13px;border-radius:14px;font-weight:600" rel="noreferrer" href="' +
      url +
      '">Открыть ХСН</a></body></html>',
  );
}
if (friend)
  console.log(
    "XCN_FIRST_INVITE_SHA256=" +
      createHash("sha256").update(friend).digest("hex"),
  );
console.log(
  "XCN_OWNER_SHA256=" + createHash("sha256").update(raw).digest("hex"),
);
