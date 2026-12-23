"use strict";

// Vendor-рантайм PDFium (WASM). Основной путь — рядом с приложением,
// в server/vendor/pdfium (входит в комплект). Запасной путь — пакет MultiTool
// pdf-to-epub (на случай обновления старой установки, где vendor ещё нет).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const VENDOR_PATH = path.join(__dirname, "vendor", "pdfium", "index.cjs");
const LEGACY_VENDOR_PATH = path.join(
  os.homedir(),
  ".config",
  "gigatool",
  "skills",
  "pdf-to-epub",
  "vendor",
  "index.cjs"
);

function resolveVendorPath() {
  if (fs.existsSync(VENDOR_PATH)) return VENDOR_PATH;
  if (fs.existsSync(LEGACY_VENDOR_PATH)) return LEGACY_VENDOR_PATH;
  return null;
}

let PDFiumLibrary = null;
let libraryError = null;

try {
  const p = resolveVendorPath();
  if (!p) throw new Error("vendor pdfium не найден: " + VENDOR_PATH);
  PDFiumLibrary = require(p).PDFiumLibrary;
  if (!PDFiumLibrary) throw new Error("PDFiumLibrary не экспортируется: " + p);
} catch (e) {
  libraryError = e && e.message ? e.message : String(e);
  PDFiumLibrary = null;
}

function getPdfium() {
  return PDFiumLibrary;
}

function pdfRuntimeAvailable() {
  return Boolean(PDFiumLibrary && !libraryError);
}

function pdfRuntimeError() {
  return libraryError;
}

module.exports = {
  PDFiumLibrary,
  getPdfium,
  pdfRuntimeAvailable,
  pdfRuntimeError,
  VENDOR_PATH,
  LEGACY_VENDOR_PATH,
};
