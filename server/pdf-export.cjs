"use strict";

// Экспорт HTML в PDF через headless-браузер (Microsoft Edge / Google Chrome).
// Механика перенесена из antirisk_pro_v4 (pdf.ps1): печатаем HTML тем же браузером,
// что и пользователь — вёрстка совпадает с экраном, без внешних библиотек.
// Если браузер не найден — возвращаем false.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

let _cache = null;
function findBrowser() {
  if (_cache) return _cache;
  const pf = process.env["ProgramFiles"] || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || "";
  const candidates = [
    path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
  ];
  for (const c of candidates) if (c && fs.existsSync(c)) { _cache = c; return c; }
  _cache = null;
  return null;
}

function pdfExportAvailable() {
  return Boolean(findBrowser());
}

/**
 * Конвертирует HTML-строку в PDF через headless-браузер.
 * @param {string} html - полный HTML-документ отчёта
 * @param {string} [outName] - имя PDF для Content-Disposition (без расширения)
 * @returns {Promise<{ok:boolean, pdf?:Buffer, name?:string}>}
 */
async function htmlToPdf(html) {
  const browser = findBrowser();
  if (!browser) return { ok: false, reason: "Не найден Microsoft Edge или Google Chrome — PDF не сформировать" };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "antirisk-pdf-"));
  const htmlFile = path.join(tmpDir, "report.html");
  const pdfFile = path.join(tmpDir, "report.pdf");
  let profileDir = null;
  try {
    // Готовим временный HTML (self-contained, кодировка UTF-8).
    fs.writeFileSync(htmlFile, html, { encoding: "utf8" });

    const uri = "file:///" + (htmlFile.replace(/\\/g, "/"));
    profileDir = path.join(os.tmpdir(), "antirisk-pro-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8));

    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-pdf-header-footer",
      "--virtual-time-budget=8000",
      "--user-data-dir=" + profileDir,
      "--print-to-pdf=" + pdfFile,
      uri,
    ];

    const r = spawnSync(browser, args, { encoding: "utf8", timeout: 80000 });
    // exit code может быть ненулевым даже при успехе — проверяем факт появления файла.

    if (!fs.existsSync(pdfFile)) return { ok: false, reason: "PDF не создан (headless-браузер не вернул файл)" };
    const size = fs.statSync(pdfFile).size;
    if (size < 500) return { ok: false, reason: "PDF подозрительно мал — вероятно, пустой" };
    return { ok: true, pdf: fs.readFileSync(pdfFile), name: "antirisk-report" };
  } finally {
    try { if (profileDir && fs.existsSync(profileDir)) fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

module.exports = { htmlToPdf, pdfExportAvailable, findBrowser };