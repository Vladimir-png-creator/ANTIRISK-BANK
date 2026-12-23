"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PDFIUM_VENDOR_PATH = path.join(
  os.homedir(),
  ".config",
  "gigatool",
  "skills",
  "pdf-to-epub",
  "vendor",
  "index.cjs"
);

// Загружаем PDFiumLibrary из пакета MultiTool pdf-to-epub, если доступен.
let PDFiumLibrary = null;
let libraryError = null;

try {
  PDFiumLibrary = require(PDFIUM_VENDOR_PATH).PDFiumLibrary;
} catch (e) {
  libraryError = e.message;
  PDFiumLibrary = null;
}

function pdfRuntimeAvailable() {
  return Boolean(PDFiumLibrary && !libraryError);
}

/**
 * Извлекает текст из PDF-файла постранично.
 * @param {string} filePath - путь к PDF-файлу
 * @returns {Promise<{pages: string[], meta: object}>}
 */
async function extractPdfText(filePath) {
  if (!pdfRuntimeAvailable()) {
    throw new Error("Рантайм PDFium недоступен: " + (libraryError || "неизвестная ошибка"));
  }

  const bytes = fs.readFileSync(filePath);
  const library = await PDFiumLibrary.init();

  try {
    const doc = await library.loadDocument(bytes);
    try {
      const pageCount = doc.getPageCount?.() || doc.getNumPages?.() || 0;
      const meta = {
        pageCount,
        title: doc.getMetaText?.("Title") ? safe(doc.getMetaText("Title")) : null,
        author: doc.getMetaText?.("Author") ? safe(doc.getMetaText("Author")) : null,
        creator: doc.getMetaText?.("Creator") ? safe(doc.getMetaText("Creator")) : null,
        producer: doc.getMetaText?.("Producer") ? safe(doc.getMetaText("Producer")) : null,
        creationDate: doc.getMetaText?.("CreationDate") ? safe(doc.getMetaText("CreationDate")) : null,
        modDate: doc.getMetaText?.("ModDate") ? safe(doc.getMetaText("ModDate")) : null,
      };

      const pages = [];
      for (let i = 0; i < pageCount; i++) {
        const page = doc.getPage(i);
        try {
          let text = "";
          try {
            text = page.getText ? page.getText() : "";
          } catch (_) {
            text = "";
          }
          pages.push(safe(text));
        } finally {
          try { page.close(); } catch (_) {}
        }
      }
      return { pages, meta };
    } finally {
      try { doc.destroy(); } catch (_) {}
    }
  } finally {
    try { library.destroy(); } catch (_) {}
  }
}

function safe(s) {
  return s == null ? "" : String(s);
}

module.exports = { extractPdfText, pdfRuntimeAvailable, pdfRuntimeError: () => libraryError };