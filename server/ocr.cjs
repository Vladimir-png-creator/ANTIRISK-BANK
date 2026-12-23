"use strict";

// OCR сканированных PDF через системный Windows OCR (WinRT).
// Без внешних npm-зависимостей:
//   - страници PDF рендерим в растровое изображение через PDFiumLibrary (vendor pdf-to-epub);
//   - пиксели кодируем в PNG вручную (node:zlib);
//   - распознаём текст одной командой PowerShell с On-Device Windows.Media.Ocr.
// Среда: только Windows.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const PDFiumLibrary = require(
  path.join(os.homedir(), ".config", "gigatool", "skills", "pdf-to-epub", "vendor", "index.cjs")
).PDFiumLibrary;
const { encodePng } = require("./ocr-png.cjs");

const OCR_PS1 = path.join(__dirname, "ocr-worker.ps1");
const PWSH = process.env.SystemRoot
  ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
  : "powershell";

// Разрешение рендера страниц для распознавания (множитель к размеру страницы в пунктах).
// Выше — детальнее текст, но дольше рендер и больше картинка. 2.0 (~144 dpi) хватает.
const SCALE = 2.0;

function extractPdfPagesIntoPng(pdfPath, tmpDir) {
  const bytes = fs.readFileSync(pdfPath);
  return (async () => {
    const lib = await PDFiumLibrary.init();
    let pngPaths = [];
    try {
      const doc = await lib.loadDocument(bytes);
      const pageCount = doc.getPageCount?.() || 0;
      try {
        for (let i = 0; i < pageCount; i++) {
          const page = doc.getPage(i);
          try {
            const r = await page.render({ scale: SCALE, colorSpace: "RGBA", render: "bitmap" });
            const out = path.join(tmpDir, "p" + i + ".png");
            fs.writeFileSync(out, encodePng(r.width, r.height, r.data));
            pngPaths.push(out);
          } finally {
            try { page.close(); } catch (_) {}
          }
        }
      } finally {
        try { doc.destroy(); } catch (_) {}
      }
    } finally {
      try { lib.destroy(); } catch (_) {}
    }
    return pngPaths;
  })();
}

function runWindowsOcr(pngPaths) {
  const json = execFileSync(PWSH, [
    "-NoProfile", "-ExecutionPolicy", "Bypass",
    "-File", OCR_PS1, "-Images", pngPaths.join(";"),
  ], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const arr = JSON.parse(json);
  const map = new Map();
  for (const item of Array.isArray(arr) ? arr : []) map.set(item.file, item.text || "");
  return pngPaths.map(p => map.get(p) || "");
}

/**
 * Распознаёт текст PDF файла через Windows OCR.
 * @param {string} pdfPath
 * @returns {Promise<{pages:string[], usedOcr:boolean}>}
 */
async function ocrPdf(pdfPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-ocr-"));
  let pages = [];
  try {
    const pngs = await extractPdfPagesIntoPng(pdfPath, tmpDir);
    pages = runWindowsOcr(pngs);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
  return { pages, usedOcr: true };
}

// Проверка доступности OCR-движка: нужен Windows и PowerShell.
// PDFium (рендер) проверяется отдельно через pdf.cjs.
function ocrSupported() {
  return process.platform === "win32";
}

module.exports = { ocrPdf, ocrSupported };