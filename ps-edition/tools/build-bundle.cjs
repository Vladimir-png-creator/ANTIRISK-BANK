"use strict";

// Сборка браузерного бандла ba-core.js из серверных JS-модулей
// (bank-detection, парсеры, анализ, owner-extract, text-encoding).
// Node-версия и PS-версия используют один и тот же код разбора:
// исходники лежат в ../server (репозиторий) или в server/ рядом с tools (PS-архив),
// бандл кладётся в public/js/ba-core.js.
//
// Запуск: node tools/build-bundle.cjs (из папки ps-edition или из корня PS-архива)

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");            // bank-analyzer (репозиторий)
const psRoot = path.join(__dirname, "..");                  // ps-edition или корень PS-архива
// Сначала ищем исходники рядом с ps-edition (вид репозитория), затем в самой
// папке PS-версии (вид архива, куда server/ кладётся рядом с public/).
const serverDir = fs.existsSync(path.join(root, "server", "bank-detection.cjs"))
  ? path.join(root, "server")
  : path.join(psRoot, "server");
const outFile = path.join(psRoot, "public", "js", "ba-core.js");

if (!fs.existsSync(path.join(serverDir, "bank-detection.cjs"))) {
  console.error("Не найдена папка server с JS-исходниками (ожидается " + serverDir + ")");
  process.exit(1);
}

const modules = [
  "bank-detection.cjs",
  "owner-extract.cjs",
  "text-encoding.cjs",
  "period-extract.cjs",
  "parsers/index.cjs",
  "parsers/alfa.cjs",
  "parsers/ce-1c.cjs",
  "parsers/nstan.cjs",
  "parsers/ozon.cjs",
  "parsers/raiffeisen.cjs",
  "parsers/sber-business.cjs",
  "parsers/tbank.cjs",
  "parsers/tochka.cjs",
  "parsers/unicredit.cjs",
  "parsers/uralsib.cjs",
  "parsers/vtb.cjs",
  "analysis/analyze.cjs",
  "analysis/categorize.cjs",
  "analysis/report.cjs",
];

function read(id) {
  return fs.readFileSync(path.join(serverDir, id.split("/").join(path.sep)), "utf8");
}

const parts = [];
parts.push("/* Автосборка: tools/build-bundle.cjs — не редактировать вручную. */");
parts.push("(function (global) {");
parts.push('"use strict";');
parts.push("var defs = {}, cache = {};");
parts.push("function normalize(fromId, p) {");
parts.push("  var base = fromId ? fromId.split('/') : [];");
parts.push("  if (base.length) base.pop();");
parts.push("  var parts = p.split('/');");
parts.push("  for (var i = 0; i < parts.length; i++) {");
parts.push("    var s = parts[i];");
parts.push("    if (!s || s === '.') continue;");
parts.push("    if (s === '..') base.pop(); else base.push(s);");
parts.push("  }");
parts.push("  return base.join('/');");
parts.push("}");
parts.push("function req(fromId, p) {");
parts.push("  var id = normalize(fromId, p);");
parts.push("  var m = cache[id];");
parts.push("  if (m) return m.exports;");
parts.push("  var fn = defs[id];");
parts.push("  if (!fn) throw new Error('Модуль не найден: ' + id);");
parts.push("  m = { exports: {} };");
parts.push("  cache[id] = m;");
parts.push("  fn(m, m.exports, function (x) { return req(id, x); });");
parts.push("  return m.exports;");
parts.push("}");
parts.push("function load(id) { return req('', id); }");

for (const id of modules) {
  const src = read(id);
  parts.push("defs[" + JSON.stringify(id) + "] = function (module, exports, require) {");
  parts.push(src);
  parts.push("};");
}

parts.push("var detection = load('bank-detection.cjs');");
parts.push("var parsers = load('parsers/index.cjs');");
parts.push("var analyzeMod = load('analysis/analyze.cjs');");
parts.push("var owner = load('owner-extract.cjs');");
parts.push("var enc = load('text-encoding.cjs');");
parts.push("var periodMod = load('period-extract.cjs');");
parts.push("global.BA = {");
parts.push("  detect: detection.detect,");
parts.push("  listFormats: detection.listFormats,");
parts.push("  getParser: parsers.getParser,");
parts.push("  parseTxtPlaceholder: parsers.parseTxtPlaceholder,");
parts.push("  analyze: analyzeMod.analyze,");
parts.push("  extractOwner: owner.extractOwner,");
parts.push("  decodeText: enc.decodeText,");
parts.push("  extractPeriodFromText: periodMod.extractPeriodFromText");
parts.push("};");
parts.push("})(typeof window !== 'undefined' ? window : this);");

fs.writeFileSync(outFile, parts.join("\n"), "utf8");
console.log("written " + outFile + " (" + fs.statSync(outFile).size + " bytes)");
