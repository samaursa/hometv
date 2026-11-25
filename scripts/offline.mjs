import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const files = (await readdir("dist", { recursive: true }))
  .map((p) => p.replaceAll("\\", "/"))
  .filter((p) => p.includes(".") && p !== "sw.js")
  .sort();
const hash = createHash("sha256");
for (const file of files) hash.update(await readFile("dist/" + file));
const source = await readFile("scripts/worker.js", "utf8");
hash.update(source);
await writeFile(
  "dist/sw.js",
  source
    .replace("__VERSION__", hash.digest("hex").slice(0, 16))
    .replace("__FILES__", JSON.stringify(files)),
);
