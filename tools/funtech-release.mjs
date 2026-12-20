#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const [assets, game] = process.argv.slice(2);
const commit = process.env.RELEASE_COMMIT || process.env.GITHUB_SHA;
if (!assets || !game || !/^[a-f0-9]{40}$/.test(commit || "")) throw Error("Missing release build identity");
const files = [join(assets, "funtech.json"), "funtech/funtech.json", "package.json"];
let version = null;
for (const path of files) {
  if (!existsSync(path)) continue;
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (typeof data.version === "string" && /^\d+\.\d+\.\d+$/.test(data.version)) { version = data.version; break; }
}
// Every runtime asset in the deploy directory is declared. Covers, legal text,
// server code and source maps are not required for gameplay.
const extensions = /\.(?:html?|js|mjs|css|json|webmanifest|png|jpe?g|gif|webp|avif|svg|ico|mp3|ogg|wav|m4a|aac|mp4|webm|woff2?|ttf|otf|wasm|bin|glb|gltf)$/i;
function inventory(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix + entry.name;
    if (entry.name.startsWith(".") || entry.name.startsWith("_") || name === "covers" || name === "admin") return [];
    if (entry.isDirectory()) return inventory(join(dir, entry.name), name + "/");
    if (name === "index.html" || name === "funtech-release.json" || !extensions.test(name)) return [];
    return /^[a-zA-Z0-9_@./-]+$/.test(name) ? [name] : [];
  });
}
execFileSync(process.execPath, ["tools/build-pwa.mjs", assets, game], { stdio: "inherit" });
writeFileSync(join(assets, "funtech-release.json"), JSON.stringify({ game, commit, version, apiContract: { client: 1, backend: [1] }, files: inventory(assets).sort() }) + "\n");
