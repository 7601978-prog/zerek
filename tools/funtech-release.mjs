#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [assets, game] = process.argv.slice(2);
const commit = process.env.GITHUB_SHA;
if (!assets || !game || !/^[a-f0-9]{40}$/.test(commit || "")) throw Error("Missing release build identity");
const files = [join(assets, "funtech.json"), "funtech/funtech.json", "package.json"];
let version = null;
for (const path of files) {
  if (!existsSync(path)) continue;
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (typeof data.version === "string" && /^\d+\.\d+\.\d+$/.test(data.version)) { version = data.version; break; }
}
writeFileSync(join(assets, "funtech-release.json"), JSON.stringify({ game, commit, version }) + "\n");
