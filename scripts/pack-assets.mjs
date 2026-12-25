import { readFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

// Only the catalog and its individual, named sprites ship with either client.
const [mode, destination] = process.argv.slice(2);
assert(["copy", "check"].includes(mode) && destination);
const manifest = "web/sticker-packs.json";
const packs = JSON.parse(readFileSync(manifest, "utf8"));
const names = new Set();
function asset(src, file) {
  const dest = join(destination, file);
  if (mode === "copy") copyFileSync(src, dest);
  else
    assert.deepEqual(readFileSync(src), readFileSync(dest), file + " mismatch");
}
asset(manifest, "sticker-packs.json");
for (const { id, title, labels } of packs) {
  assert(/^[a-z][a-z0-9-]*$/.test(id) && title && labels.length > 0);
  for (const [i, label] of labels.entries()) {
    const file = id + "-" + (i + 1) + ".png";
    assert(!names.has(file) && label.trim());
    names.add(file);
    const path = join("shared/stickers", file);
    const data = readFileSync(path);
    assert(data.subarray(1, 4).toString() === "PNG" && data[25] === 6);
    assert.equal(data.readUInt32BE(16), data.readUInt32BE(20));
    asset(path, file);
  }
}
console.log(
  "PASS " +
    mode +
    " " +
    names.size +
    " transparent stickers from " +
    packs.length +
    " packs",
);
