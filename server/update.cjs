"use strict";

// Проверка и применение обновления «АНТИРИСК — проверка банковской выписки»
// через GitHub Releases.
// Логика вдохновлена contractor_v14:
//   - GET api.github.com/repos/<owner>/<repo>/releases/latest → тег и версия
//   - скачивание файлов по raw-URL тега
//   - резервные копии (.bak) рядом с файлами
//   - тихие ошибки: программа не падает из-за проблем с сетью
// Чтобы включить: задайте переменную окружения UPDATE_URL (см. README),
// либо пропишите её в desktop-version.json рядом с этим файлом.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const VERSION = "2.3.11";
const ROOT = path.join(__dirname, "..");

// Имя JSON-файла с настройками обновления (desktop-version.json).
const CONFIG_FILE = path.join(ROOT, "desktop-version.json");

// Список файлов, которые обновляются по этому механизму (как в contractor_v14).
const FILES = [
  "start.bat",
  "start-debug.bat",
  "start-foreground.bat",
  "package.json",
  "README.md",
  "server/pdfium.cjs",
  "server/vendor/pdfium/index.cjs",
  "server/vendor/pdfium/pdfium.wasm",
  "server/vendor/pdfium/jszip.bundle.cjs",
  "server/vendor/pdfium/xml.cjs",
  "server/vendor/pdfium/LICENSE.md",
  "server/vendor/pdfium/THIRD_PARTY_NOTICES.md",
  "server/vendor/pdfium/XML-LICENSE",
  "server/server.cjs",
  "server/bank-detection.cjs",
  "server/ocr.cjs",
  "server/ocr-png.cjs",
  "server/ocr-worker.ps1",
  "server/owner-extract.cjs",
  "server/pdf.cjs",
  "server/pdf-export.cjs",
  "server/text-encoding.cjs",
  "server/update.cjs",
  "server/analysis/analyze.cjs",
  "server/analysis/categorize.cjs",
  "server/analysis/report.cjs",
  "server/parsers/alfa.cjs",
  "server/parsers/ce-1c.cjs",
  "server/parsers/index.cjs",
  "server/parsers/nstan.cjs",
  "server/parsers/ozon.cjs",
  "server/parsers/raiffeisen.cjs",
  "server/parsers/sber-business.cjs",
  "server/parsers/tbank.cjs",
  "server/parsers/tochka.cjs",
  "server/parsers/uralsib.cjs",
  "server/parsers/vtb.cjs",
  "public/index.html",
];

function loadConfig() {
  let fromEnv = process.env.UPDATE_URL || "";
  let conf = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) conf = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  } catch (_) { conf = {}; }
  // Приоритет: переменная окружения → desktop-version.json
  const url = fromEnv || (conf && conf.updateUrl) || "";
  const version = conf && conf.desktopVersion ? String(conf.desktopVersion) : VERSION;
  return { url, version };
}

async function httpGet(url, timeoutMs) {
  // Чистый fetch (Node 18+). Не роняет процесс: на любой сбой — ok=false.
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "Accept": "application/json, text/plain, */*", "User-Agent": "AntiriskBank/" + VERSION },
    });
    clearTimeout(t);
    if (!res.ok) return { ok: false, error: "HTTP " + res.status };
    const text = await res.text();
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

async function httpGetBuffer(url, timeoutMs) {
  // То же, что httpGet, но для бинарных файлов (wasm/png/...).
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "Accept": "*/*", "User-Agent": "AntiriskBank/" + VERSION },
    });
    clearTimeout(t);
    if (!res.ok) return { ok: false, error: "HTTP " + res.status };
    const ab = await res.arrayBuffer();
    return { ok: true, buf: Buffer.from(ab) };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

// Безопасный относительный путь внутри папки приложения.
function isSafeRel(name) {
  if (!name || typeof name !== "string") return false;
  if (/^[\\/]/.test(name)) return false;
  if (name.includes("..")) return false;
  if (/^[a-zA-Z]:/.test(name)) return false;
  return !/[<>:"|?*]/.test(name);
}

// Минимальная реализация SemVer-сравнения: только major.minor.patch.
function parseSemver(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!m) return null;
  return { major: parseInt(m[1], 10), minor: parseInt(m[2] || "0", 10), patch: parseInt(m[3] || "0", 10) };
}

function semverCmp(a, b) {
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

async function getGithubReleaseInfo(url) {
  if (!url) return { ok: false, error: "Обновление не настроено" };
  const r = await httpGet(url, 20000);
  if (!r.ok) return { ok: false, error: r.error };
  let json;
  try { json = JSON.parse(r.text); } catch (e) { return { ok: false, error: "Некорректный JSON ответа GitHub" }; }
  const tag = (json && json.tag_name) || "";
  if (!tag) return { ok: false, error: "В ответе нет tag_name" };
  const ver = tag.replace(/^v/i, "");
  return { ok: true, tag, version: ver, files: FILES };
}

function repoFromApiUrl(url) {
  const m = /repos\/([^/]+\/[^/]+)\//.exec(url || "");
  return m ? m[1] : null;
}

async function checkForUpdate() {
  const { url, version } = loadConfig();
  if (!url) {
    return { ok: false, error: "Обновление не настроено (нет UPDATE_URL / desktop-version.json)" };
  }
  const info = await getGithubReleaseInfo(url);
  if (!info.ok) return { ok: false, error: info.error };
  const cur = parseSemver(version);
  const rem = parseSemver(info.version);
  const available = cur && rem && semverCmp(rem, cur) > 0;
  return {
    ok: true,
    available,
    current: version,
    version: info.version,
    tag: info.tag,
  };
}

async function applyUpdate() {
  const { url, version } = loadConfig();
  if (!url) return { ok: false, error: "Обновление не настроено" };
  const info = await getGithubReleaseInfo(url);
  if (!info.ok) return { ok: false, error: info.error };
  const cur = parseSemver(version);
  const rem = parseSemver(info.version);
  if (!cur || !rem || semverCmp(rem, cur) <= 0) {
    return { ok: false, error: "Версия актуальна (" + version + ")" };
  }
  const repo = repoFromApiUrl(url);
  if (!repo) return { ok: false, error: "Не удалось извлечь репозиторий из UPDATE_URL" };

  const downloaded = [];
  const failed = [];
  const tag = info.tag;

  for (const name of info.files) {
    if (!isSafeRel(name)) { continue; }
    const target = path.join(ROOT, name);
    if (!path.resolve(target).startsWith(path.resolve(ROOT) + path.sep)) { continue; }
    const remoteUrl = `https://raw.githubusercontent.com/${repo}/${tag}/${name}`;
    const binary = /\.(wasm|png|ico|exe|zip|jpg|jpeg|gif)$/i.test(name);
    let data = null;
    if (binary) {
      const rb = await httpGetBuffer(remoteUrl, 60000);
      if (!rb.ok) { failed.push(name); continue; }
      data = rb.buf;
    } else {
      const r = await httpGet(remoteUrl, 30000);
      if (!r.ok) { failed.push(name); continue; }
      // Проверка, что скачался текстовый файл, а не HTML-страница ошибки
      if (/^\s*</.test(r.text.slice(0, 200)) || r.text.length < 50) {
        failed.push(name);
        continue;
      }
      data = Buffer.from(r.text, "utf8");
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Бэкап текущего файла
      if (fs.existsSync(target)) {
        try {
          fs.copyFileSync(target, target + ".bak");
        } catch (_) { /* не фатально */ }
      }
      fs.writeFileSync(target, data);
      downloaded.push(name);
    } catch (e) {
      failed.push(name);
    }
  }

  if (downloaded.length > 0 && failed.length === 0) {
    // Обновляем локальную версию в desktop-version.json (сохраняем updateUrl)
    try {
      const conf = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
      conf.desktopVersion = info.version;
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(conf, null, 2), "utf8");
    } catch (_) { /* не фатально */ }
    return { ok: true, downloaded: downloaded.length, version: info.version, current: version };
  }
  return { ok: false, error: "Не удалось обновить: " + failed.join(", ") };
}

module.exports = { checkForUpdate, applyUpdate, loadConfig, getGithubReleaseInfo, VERSION };
