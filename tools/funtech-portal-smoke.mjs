#!/usr/bin/env node
import { execFileSync } from "node:child_process";
const [portal, id, source, api] = process.argv.slice(2);
const expected = process.env.RELEASE_COMMIT || process.env.GITHUB_SHA;
if (!portal || !id || !source || !expected) throw Error("Missing portal release identity");

const ping = new URL("/api/v1/publisher/ping", portal);
ping.searchParams.set("url", source);
const response = await fetch(ping, { method: "POST", headers: { "user-agent": "funtech-ci" }, signal: AbortSignal.timeout(15000) });
if (!response.ok) throw Error("Publisher ping HTTP " + response.status);
const notification = await response.json();
if (!notification.games?.includes(id)) throw Error("Game is not attached to this Publisher");

let last;
for (let attempt = 0; attempt < 45; attempt++) {
  try {
    const card = new URL("/api/v1/games/" + id, portal);
    card.searchParams.set("release", expected);
    const r = await fetch(card, { headers: { "user-agent": "funtech-ci" }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Error("Catalog HTTP " + r.status);
    const { game } = await r.json();
    if (game?.sourceCommit === expected) {
      const args = ["tools/funtech-smoke.mjs", game.playUrl.replace(/\/$/, ""), ...(api ? [api] : [])];
      execFileSync(process.execPath, args, { stdio: "inherit" });
      console.log("Publisher verified", id, game.version, expected.slice(0, 12));
      process.exit(0);
    }
    last = game?.sourceCommit || "not copied yet";
  } catch (error) { last = error.message; }
  console.log("Waiting for Publisher", id, expected.slice(0, 8), String(last).slice(0, 150));
  await new Promise(resolve => setTimeout(resolve, 12000));
}
throw Error("Publisher did not activate verified commit: " + last);
