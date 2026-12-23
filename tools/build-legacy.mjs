import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import babel from "@babel/core";
import presetEnv from "@babel/preset-env";
import postcss from "postcss";
import customProperties from "postcss-custom-properties";
import { parse } from "acorn";

const require = createRequire(import.meta.url);
const htmlPath = "public/index.html";
const source = readFileSync(htmlPath, "utf8");
const options = { sourceType: "script", presets: [[presetEnv, {
  targets: { chrome: "38", safari: "8" }, modules: false, bugfixes: true,
}]], comments: false, compact: false };
function compile(code) {
  const transformed = babel.transformSync(code, options).code;
  parse(transformed, { ecmaVersion: 5 });
  return transformed.replace(/<\/script/gi, "<\\/script");
}
const polyfills = [
  readFileSync(require.resolve("core-js-bundle/minified.js"), "utf8"),
  readFileSync(require.resolve("whatwg-fetch/dist/fetch.umd.js"), "utf8"),
  readFileSync("tools/legacy-dom.js", "utf8"),
].join("\n;\n");
parse(polyfills, { ecmaVersion: 5 });
writeFileSync("public/assets/legacy-polyfills.js", polyfills);
const styles = [...source.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gi)];
let html = source;
for (const match of styles) {
  const css = (await postcss([customProperties({ preserve: true })]).process(match[1], { from: undefined })).css;
  html = html.replace(match[0], "<style>" + css + "</style>");
}
html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (all, attrs, body) => {
  if (/\bsrc\s*=|\btype\s*=/.test(attrs) || !body.trim()) return all;
  return "<script" + attrs + ">" + compile(body) + "</script>";
});
// Only old TV browsers get the polyfills: phones and computers must not download them.
const polyfillLoader = 'if(!window.Promise||!window.fetch||!window.URLSearchParams||!window.Map||!window.Set||!window.Symbol||!Object.assign||!Object.entries||!Object.fromEntries||' +
  '!Array.from||!Array.prototype.includes||!Array.prototype.flat||!Array.prototype.flatMap||!String.prototype.padStart||!window.Element||!Element.prototype.closest||!Element.prototype.append||' +
  '!Element.prototype.replaceChildren||!window.KeyboardEvent||!("key" in KeyboardEvent.prototype)||!window.CSS||!CSS.supports||!CSS.supports("display","grid"))' +
  'document.write(\'<script src="assets/legacy-polyfills.js"><\\/script>\');';
parse(polyfillLoader, { ecmaVersion: 5 });
html = html.replace(/<meta charset="utf-8">/, meta => meta + "\n<script>" + polyfillLoader + "</script>");
html = html.replace("</head>", '<link rel="stylesheet" href="assets/legacy-tv.css">\n</head>');
writeFileSync(htmlPath, html);
writeFileSync("public/pwa.js", compile(readFileSync("public/pwa.js", "utf8")));
console.log("Zerek: inline scripts and PWA loader verified as ES5; compatibility polyfills and CSS fallbacks emitted.");
