import { cp, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const target = "build/homeTV-extension";
await mkdir(target, { recursive: true });
await cp("extension", target, { recursive: true });
await cp("dist", join(target, "app"), { recursive: true });
// Vite's content hashes change on rebuild. Keep only current generated bundles.
const assets = join(target, "app", "assets");
const current = new Set(await readdir("dist/assets"));
for (const name of await readdir(assets)) {
  if (/^index-[A-Za-z0-9_-]+\.(?:css|js)$/.test(name) && !current.has(name)) {
    await unlink(join(assets, name));
  }
}
const index = join(target, "app", "index.html");
const html = await readFile(index, "utf8");
await writeFile(
  index,
  html.replace(
    "<head>",
    '<head>\n    <script src="../home-bridge.js"></script>',
  ),
);
console.log("Load the unpacked extension from " + target);
