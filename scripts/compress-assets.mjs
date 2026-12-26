// The server can embed these variants directly without compressing live traffic.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
const folder = process.argv[2];
const files = readdirSync(folder).filter((name) => /\.(js|css)$/.test(name));
if (!files.length) throw Error("No JS or CSS assets in " + folder);
for (const name of files) {
  const file = join(folder, name);
  const src = readFileSync(file);
  writeFileSync(
    file + ".br",
    brotliCompressSync(src, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: 9,
      },
    }),
  );
  writeFileSync(file + ".gz", gzipSync(src, { level: 9 }));
}
console.log("Built gzip and Brotli versions for", files.length, "bundles");
