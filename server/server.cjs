"use strict";

// Локальный HTTP-сервер банковского анализатора.
// Без внешних зависимостей (только встроенные node-модули).
// - GET  /              → static UI
// - POST /api/analyze   → multipart: файл выписки (PDF/TXT)
// - GET  /api/formats   → список поддерживаемых форматов
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { detect, listFormats } = require("./bank-detection.cjs");
const parsers = require("./parsers/index.cjs");
const { analyze } = require("./analysis/analyze.cjs");
const { extractPdfText, pdfRuntimeAvailable } = require("./pdf.cjs");
const { ocrPdf, ocrSupported } = require("./ocr.cjs");
const { htmlToPdf, pdfExportAvailable } = require("./pdf-export.cjs");
const { decodeText } = require("./text-encoding.cjs");
const { extractOwner } = require("./owner-extract.cjs");
const { extractPeriodFromText } = require("./period-extract.cjs");
const update = require("./update.cjs");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
// Базовый порт; если он занят (другим приложением или HTTP.sys), сервер сам
// берёт следующий свободный из диапазона BASE_PORT..BASE_PORT+19.
const BASE_PORT = parseInt(process.env.PORT, 10) || 8090;
const PORT_TRIES = 20;
let PORT = BASE_PORT;
const PORT_FILE = path.join(__dirname, "..", "server.port");
const HOST = "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": MIME[".json"], "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function sendHtml(res, code, html) {
  res.writeHead(code, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

function legalPage() {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>АНТИРИСК — правовая информация</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;font-family:"Segoe UI",Tahoma,sans-serif;color:#16202B;background:linear-gradient(172deg,#4CABDA 0%,#2E82BC 46%,#14527E 100%);padding:40px 24px}
.wrap{max-width:820px;margin:0 auto;background:#fff;border-radius:16px;padding:36px 40px;box-shadow:0 30px 70px -20px rgba(0,0,0,.45)}
h2{margin:0 0 6px;font-size:21px;color:#1B3A5C}
.sub{margin:0 0 22px;font-size:13px;color:#5B6B7C}
.legal p{margin:0 0 14px;font-size:14px;line-height:1.7;color:#333}
.legal p:last-child{margin-bottom:0}
.back{display:inline-block;margin-top:24px;padding:11px 24px;border-radius:9px;background:#1B3A5C;color:#fff;text-decoration:none;font-weight:700;font-size:13.5px}
.back:hover{background:#14375A}
</style></head><body><div class="wrap">
<h2>Правовая информация</h2>
<p class="sub">Условия использования программы «АНТИРИСК»</p>
<div class="legal">
<p>Исключительное право на программу «АНТИРИСК» принадлежит Рождественскому Владимиру Анатольевичу.</p>
<p>Уведомление относится к программе «АНТИРИСК», её собственному исходному коду и документации.</p>
<p>Без письменного разрешения правообладателя не допускаются копирование, изменение, распространение программы, передача её копий третьим лицам и развёртывание самостоятельных экземпляров, за исключением случаев, предусмотренных законом.</p>
<p>Обычная работа через предоставленный веб-интерфейс, включая необходимую для неё загрузку файлов браузером, а также сохранение и использование сформированных отчётов разрешены в пределах предоставленного доступа. Доступ к сервису не означает передачу исключительного права на программу.</p>
<p>Сторонние библиотеки, шрифты, модели и другие компоненты сохраняют собственные лицензии и указания правообладателей. Настоящее уведомление их не изменяет.</p>
<p>Проверки и использование полученных сведений допускаются только при наличии законных оснований.</p>
</div>
<a class="back" href="/">На главную</a>
</div></body></html>`;
}

function aboutPage() {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>АНТИРИСК — сведения о продукте</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;font-family:"Segoe UI",Tahoma,sans-serif;color:#16202B;background:linear-gradient(172deg,#4CABDA 0%,#2E82BC 46%,#14527E 100%);padding:40px 24px}
.wrap{max-width:820px;margin:0 auto;background:#fff;border-radius:16px;padding:36px 40px;box-shadow:0 30px 70px -20px rgba(0,0,0,.45)}
h2{margin:0 0 6px;font-size:21px;color:#1B3A5C}
.about-ver{font-size:15px;font-weight:800;color:#2E5C8A;margin:18px 0 4px;letter-spacing:.4px}
.about-ver-sub{font-size:12.5px;color:#7A8A99;margin-bottom:18px}
.legal p{margin:0 0 14px;font-size:14px;line-height:1.7;color:#333}
.legal p:last-child{margin-bottom:0}
.back{display:inline-block;margin-top:24px;padding:11px 24px;border-radius:9px;background:#1B3A5C;color:#fff;text-decoration:none;font-weight:700;font-size:13.5px}
.back:hover{background:#14375A}
</style></head><body><div class="wrap">
<h2>Сведения о продукте</h2>
<p class="legal">АНТИРИСК — проверка банковских выписок по расчётным счетам: анализ поступлений и списаний, риск-оценка, аномалии. Итог проверки сводится в отчёт.</p>
<p class="legal">Всё выполняется локально на этом компьютере. Данные никуда не отправляются: сервер слушает только адрес 127.0.0.1.</p>
<div class="about-ver">АНТИРИСК</div>
<div class="about-ver-sub">Веб-версия Bank Analyzer</div>
<a class="back" href="/">На главную</a>
</div></body></html>`;
}

async function handleUpdateCheck(res) {
  try {
    const r = await update.checkForUpdate();
    return sendJson(res, 200, r);
  } catch (e) {
    return sendJson(res, 200, { ok: false, error: String(e && e.message || e) });
  }
}

async function handleUpdateApply(res) {
  try {
    const r = await update.applyUpdate();
    if (r.ok) return sendJson(res, 200, r);
    return sendJson(res, 200, r);
  } catch (e) {
    return sendJson(res, 200, { ok: false, error: String(e && e.message || e) });
  }
}

function handleShutdown(req, res) {
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>АНТИРИСК — работа завершена</title>
<style>
body{margin:0;background:#E9F1FA;color:#1A1A1A;font-family:'Segoe UI','Segoe UI Variable',Roboto,Arial,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
.card{max-width:480px;margin:24px;padding:36px 32px;background:#fff;border-radius:14px;box-shadow:0 6px 18px rgba(0,0,0,.10);text-align:center;border:1px solid #E6EBF1}
.ico{font-size:52px;line-height:1}
h1{font-size:22px;margin:16px 0 8px;color:#0F3460}
p{font-size:15px;color:#555;margin:0 0 22px;line-height:1.5}
.btn{display:inline-block;background:#0F3460;color:#fff;border:0;border-radius:8px;padding:12px 26px;font-size:15px;font-weight:600;font-family:inherit;cursor:pointer}
.btn:hover{background:#14406e}
</style></head>
<body>
<div class="card">
  <div class="ico">&#10004;</div>
  <h1>Работа программы завершена</h1>
  <p>Программа «АНТИРИСК» остановлена. Эту вкладку можно закрыть.</p>
  <button type="button" class="btn" onclick="window.close()">Закрыть вкладку</button>
</div>
</body></html>`;
  sendHtml(res, 200, html);
  setTimeout(() => { try { process.exit(0); } catch (_) {} }, 400);
}

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end("Not found");
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache", "Expires": "0" });
    res.end(data);
  });
}

// Разбор multipart/form-data (одна загрузка файла). Возвращает { name, buffer }
function parseMultipart(req, boundary) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      chunks.push(c);
      size += c.length;
      if (size > 100 * 1024 * 1024) {
        req.destroy();
        reject(new Error("Файл слишком большой (>100 МБ)"));
      }
    });
    req.on("end", () => {
      try {
        const body = Buffer.concat(chunks);
        const b = Buffer.from("--" + boundary);
        const idx = body.indexOf(b);
        if (idx < 0) return resolve(null);
        // найти маркер filename="..."
        const headerEnd = body.indexOf(Buffer.from("\r\n\r\n"), idx);
        if (headerEnd < 0) return resolve(null);
        const headerBuf = body.subarray(idx + b.length, headerEnd).toString("utf8");
        const nameMatch = /filename="([^"]*)"/i.exec(headerBuf);
        // тело идёт после \r\n\r\n, до следующего --boundary
        let dataEnd = body.indexOf(Buffer.from("\r\n--" + boundary), headerEnd + 4);
        if (dataEnd < 0) dataEnd = body.length;
        const data = body.subarray(headerEnd + 4, dataEnd);
        resolve({ name: nameMatch ? nameMatch[1] : "upload", buffer: data });
      } catch (e) {
        reject(e);
      }
    });
  });
}

async function handleAnalyze(req, res) {
  const ctype = req.headers["content-type"] || "";
  const mt = /boundary=([^;]+)/i.exec(ctype);
  if (!mt) {
    return sendJson(res, 400, { error: "Ожидается multipart/form-data" });
  }
  const file = await parseMultipart(req, mt[1].trim());
  if (!file || !file.buffer.length) {
    return sendJson(res, 400, { error: "Файл не передан или пуст" });
  }

  const ext = path.extname(file.name).toLowerCase();
  // PDF определяем и по расширению, и по сигнатуре файла «%PDF-»: файл без
  // расширения с PDF-содержимым разбирается как PDF, а не как TXT.
  const isPdf = ext === ".pdf" || (file.buffer.length >= 5 && file.buffer.subarray(0, 5).toString("latin1") === "%PDF-");
  const isTxt = !isPdf;

  let textPages;
  let meta = {};
  let rawText = "";
  let runtimeMissing = null;
  let parseWarn = null;

  if (isPdf) {
    if (!pdfRuntimeAvailable()) {
      runtimeMissing = "Рантайм PDFium недоступен на этой машине";
    } else {
      // сохраняем во временный файл, т.к. pdfium требует файловый путь
      const tmp = path.join(os.tmpdir(), "mul-analyze-" + Date.now() + ".pdf");
      fs.writeFileSync(tmp, file.buffer);
      let usedOcr = false;
      try {
        const r = await extractPdfText(tmp);
        textPages = r.pages;
        meta = r.meta;
        rawText = textPages.join("\n");
        // Сканированные PDF без текстового слоя: извлекаем текст через системный Windows OCR.
        if (!rawText.trim() && ocrSupported()) {
          const ocrPages = (meta && meta.pageCount) || 0;
          if (ocrPages > 80) {
            return sendJson(res, 422, { error: "Слишком много страниц для OCR: " + ocrPages + ". Разбейте файл на части до 80 страниц или загрузите выписку с текстовым слоем." });
          }
          try {
            const o = await ocrPdf(tmp);
            textPages = o.pages;
            rawText = textPages.join("\n");
            meta = { ...(meta || {}), ocr: true, ocrPageCount: textPages.length };
            usedOcr = true;
          } catch (ocrErr) {
            rawText = "";
            parseWarn = "OCR не удался: " + String(ocrErr && ocrErr.message || ocrErr);
          }
        }
      } finally {
        try { fs.unlinkSync(tmp); } catch (_) {}
      }
    }
  } else {
    const decoded = decodeText(file.buffer);
    rawText = decoded.text;
    textPages = [rawText];
  }

  if (runtimeMissing) {
    return sendJson(res, 500, { error: runtimeMissing });
  }

  const det = detect(rawText, file.name);
  let ops = [];
  let header = {};
  let parseError = null;
  let warnings = [];

  if (det.format) {
    const parser = parsers.getParser(det.format);
    if (parser) {
      const r = parser.parse(textPages, meta);
      ops = r.ops;
      header = r.header || {};
      warnings = Array.isArray(r.warnings) ? r.warnings : [];
    } else if (det.kind === "txt") {
      const r = parsers.parseTxtPlaceholder(rawText);
      return sendJson(res, 200, { error: r.error, format: det, ops: [], header: {}, analysis: null });
    }
  } else {
    parseError = "Не удалось распознать формат банковской выписки.";
  }

  // ИНН / имя владельца счёта.
  // СберБизнес (и другие форматы, где парсер уже заполнил clientInn/clientName)
  // дают их напрямую. Для остальных банков применяем общее правило:
  // из шапки выписки, а при отсутствии ИНН в шапке — из тела таблицы.
  if (!header.clientInn || !header.clientName) {
    const owner = extractOwner(textPages[0] || "", rawText, header.account);
    if (!header.clientName && owner.name) header.clientName = owner.name;
    if (!header.clientInn && owner.inn) header.clientInn = owner.inn;
  }

  // Период выписки: из имени файла, если парсер его не заполнил; иначе — из текста шапки.
  if (!header.period) header.period = extractPeriodFromName(file.name);
  if (!header.period) header.period = extractPeriodFromText(rawText);

  if (warnings.length) header.warnings = warnings;

  let analysis = null;
  if (ops.length) {
    analysis = analyze(ops, header.account, header);
  }

  sendJson(res, 200, {
    file: { name: file.name, size: file.buffer.length, pages: textPages?.length, ocr: meta.ocr === true },
    format: det,
    parseError,
    parseWarn,
    warnings,
    header,
    summary: {
      ops: ops.length,
      credit: analysis?.kpi.creditTotal ?? 0,
      debit: analysis?.kpi.debitTotal ?? 0,
      counterparties: analysis?.kpi.counterparties ?? 0,
    },
    allOps: ops.map((o) => ({
      date: o.date,
      direction: o.direction,
      amount: o.amount,
      counterparty: o.counterparty,
      counterpartyInn: o.counterpartyInn,
      counterpartyBank: o.counterpartyBank,
      counterpartyAccount: o.counterpartyAccount,
      bic: o.bik,
      docNumber: o.docNumber,
      purpose: o.purpose,
    })),
    kpi: analysis?.kpi || null,
    analysis,
    limit: 5000,
  });
}

// Извлекает период из имени файла вида «... за 2025.09.30-2026.09.29 ...»
// или «... 01.01.2026 – 30.09.2026 ...». Возвращает «ДД.ММ.ГГГГ – ДД.ММ.ГГГГ» или null.
function extractPeriodFromName(name) {
  const s = String(name);
  let m = /(\d{4})\.(\d{2})\.(\d{2})\s*-\s*(\d{4})\.(\d{2})\.(\d{2})/.exec(s);
  if (m) return `${m[3]}.${m[2]}.${m[1]} – ${m[6]}.${m[5]}.${m[4]}`;
  m = /(\d{2})\.(\d{2})\.(\d{4})[^0-9]{1,8}(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
  if (m) return `${m[1]}.${m[2]}.${m[3]} – ${m[4]}.${m[5]}.${m[6]}`;
  return null;
}

// POST /api/pdf: принимает JSON {html} — self-contained HTML отчёта, печатает его
// в PDF через headless-браузер (как в antirisk_pro_v4) и отдаёт на скачивание.
function handlePdfExport(req, res) {
  let body = "";
  req.on("data", (c) => {
    if (body.length > 32 * 1024 * 1024) { req.destroy(); return; }
    body += c;
  });
  req.on("end", async () => {
    try {
      let html = body;
      const ct = req.headers["content-type"] || "";
      if (ct.includes("application/json")) {
        try { html = JSON.parse(body).html || ""; } catch (_) { html = ""; }
      }
      if (!html || html.length < 100) {
        return sendJson(res, 400, { error: "Нет HTML для печати" });
      }
      const r = await htmlToPdf(html);
      if (!r.ok) return sendJson(res, 500, { error: r.reason || "PDF не создан. Нужен Microsoft Edge или Google Chrome." });
      const name = "antirisk-report.pdf";
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Length": r.pdf.length,
        "Content-Disposition": 'attachment; filename="' + name + '"',
        "Cache-Control": "no-store",
      });
      res.end(r.pdf);
    } catch (e) {
      try { sendJson(res, 500, { error: String(e && e.message || e) }); } catch (_) {}
    }
  });
  req.on("error", () => { try { sendJson(res, 400, { error: "Ошибка передачи" }); } catch (_) {} });
}

// Защита от запросов с чужих страниц (CSRF / DNS rebinding): POST принимаем
// только со своего origin — 127.0.0.1:PORT или localhost:PORT.
function isSameOrigin(req) {
  const allowed = ["127.0.0.1:" + PORT, "localhost:" + PORT];
  const h = String(req.headers.host || "").toLowerCase();
  if (h && !allowed.includes(h)) return false;
  const o = String(req.headers.origin || "").toLowerCase();
  if (o && !allowed.some((x) => o === "http://" + x)) return false;
  const fs = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (fs && fs !== "same-origin" && fs !== "none") return false;
  return true;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://" + HOST);
  const pathname = url.pathname;
  try {
    if (req.method !== "GET" && !isSameOrigin(req)) {
      return sendJson(res, 403, { error: "Запрос отклонён: разрешены только локальные запросы этой страницы" });
    }
    // Ограничение размера тела запроса: /api/pdf — 32 МБ, остальные — 128 МБ.
    const cl = parseInt(req.headers["content-length"] || "0", 10) || 0;
    const maxBody = pathname === "/api/pdf" ? 32 * 1024 * 1024 : 128 * 1024 * 1024;
    if (cl > maxBody) {
      res.setHeader("Connection", "close");
      return sendJson(res, 413, { error: "Слишком большой размер запроса" });
    }
    if (req.method === "GET" && pathname === "/api/formats") {
      return sendJson(res, 200, { formats: listFormats(), pdfRuntime: pdfRuntimeAvailable() });
    }
    if (req.method === "POST" && pathname === "/api/analyze") {
      return handleAnalyze(req, res).catch((e) => sendJson(res, 500, { error: String(e && e.message || e) }));
    }
    if (req.method === "POST" && pathname === "/api/pdf") {
      return handlePdfExport(req, res);
    }
    if (req.method === "GET" && pathname === "/legal") {
      return sendHtml(res, 200, legalPage());
    }
    if (req.method === "GET" && pathname === "/about") {
      return sendHtml(res, 200, aboutPage());
    }
    if (req.method === "POST" && pathname === "/shutdown") {
      return handleShutdown(req, res);
    }
    if (req.method === "POST" && pathname === "/update-check") {
      return handleUpdateCheck(res);
    }
    if (req.method === "POST" && pathname === "/update-apply") {
      return handleUpdateApply(res);
    }
    if (req.method === "GET") {
      return serveStatic(req, res, pathname);
    }
    res.writeHead(405).end("Method not allowed");
  } catch (e) {
    sendJson(res, 500, { error: String(e && e.message || e) });
  }
});

// Автоопределение свободного порта: start.bat читает фактический порт из
// server.port и открывает браузер уже по нему.
server.on("listening", () => {
  try {
    fs.writeFileSync(PORT_FILE, String(PORT), "ascii");
  } catch (_) {}
  console.log(`Bank Analyzer // started: http://${HOST}:${PORT}`);
  console.log(`PDF support: ${pdfRuntimeAvailable() ? "yes" : "NO"}`);
});

server.on("error", (err) => {
  const code = err && err.code;
  // EADDRINUSE — порт занят сокетом; EACCES на Windows — порт удерживает
  // зарезервировавший его драйвер/служба (например, HTTP.sys на 0.0.0.0:8090).
  const busy = code === "EADDRINUSE" || code === "EACCES";
  if (busy && PORT < BASE_PORT + PORT_TRIES - 1) {
    console.error("[start] port " + PORT + " is busy (" + code + "), trying " + (PORT + 1));
    PORT += 1;
    server.listen(PORT, HOST);
    return;
  }
  if (busy) {
    console.error("[start] ports " + BASE_PORT + "-" + (BASE_PORT + PORT_TRIES - 1) + " are busy - server not started.");
    process.exit(1);
  }
  console.error("[server] error:", err && err.message || err);
});

server.listen(PORT, HOST);

// Never let the process die silently: keep it alive on unexpected errors.
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err && err.stack || err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});

process.on("SIGINT", () => server.close(() => process.exit(0)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));