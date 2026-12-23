"use strict";

// Парсер выписок в формате 1CClientBankExchange (текстовые выгрузки банк-клиентов:
// Альфа-Бизнес, ВТБ, Сбербанк Бизнес Онлайн, др.).
// Кодировка текста уже нормализована до UTF-8 (см. text-encoding.cjs).
//
// Формат: строки "Ключ=Значение". Блоки операций ограничены маркерами
//   СекцияДокумент=...  и  КонецДокумента
// Направление определяем по собственному счёту:
//   ПлательщикСчет == ownAccount  -> списание (debit)
//   ПолучательСчет == ownAccount  -> поступление (credit)

const RUBS = (n) => Math.round(n * 100) / 100;

function parse(textPages, meta) {
  // textPages: массив. Для TXT это один элемент с полным текстом.
  const raw = Array.isArray(textPages) ? textPages.join("\n") : String(textPages || "");

  const ownAccount = detectOwnAccount(raw);

  const ops = [];
  // Разбиваем на блоки документов.
  const blocks = splitDocumentBlocks(raw);

  for (const block of blocks) {
    const rec = parseKeyValues(block.lines || block);
    const op = buildOp(rec, ownAccount);
    if (op) ops.push(op);
  }

  const header = buildHeader(raw, meta, ownAccount);

  return { ops, header, ownAccount };
}

function detectOwnAccount(text) {
  // РасчСчет в шапке (до первой СекцияРасчСчет) или в секции расч.счёта.
  const m = /(?:^|\n)РасчСчет=(\d{20})/.exec(text);
  return m ? m[1] : null;
}

function buildHeader(raw, meta, ownAccount) {
  const get = (re) => {
    const m = re.exec(raw);
    return m ? m[1] : null;
  };
  const bank =
    get(/Отправитель=(.*)/) ||
    get(/Банк1=(.*)/) ||
    null;
  // Владелец счёта в 1CClientBankExchange: в проводках счёт владельца фигурирует как
  // ПлательщикСчет (исходящие) или ПолучательСчет (входящие). Берём имя/ИНН из
  // первой такой записи: поля Плательщик* / Получатель*.
  const owner = extractOwnerFromRecords(raw, ownAccount);
  return {
    bank: bank ? bank.replace(/\s+/g, " ").trim() : null,
    account: ownAccount,
    fromDate: get(/ДатаНачала=(\d{2}\.\d{2}\.\d{4})/),
    toDate: get(/ДатаКонца=(\d{2}\.\d{2}\.\d{4})/),
    opener: bank,
    clientName: owner.name,
    clientInn: owner.inn,
  };
}

// Имя + ИНН владельца счёта из 1CClientBankExchange. Владелец — сторона,
// чей счёт (ПлательщикСчет/ПолучательСчет) равен собственному счёту.
function extractOwnerFromRecords(raw, ownAccount) {
  if (!raw || !ownAccount) return { name: null, inn: null };
  const lines = String(raw).split(/\r?\n/);
  // Ищем первую запись, где сторона оплаты == ownAccount. Собираем по всему файлу
  // имя и ИНН из полей этой стороны (Плательщик1/ПлательщикИНН или Получатель1/ПолучательИНН).
  for (let i = 0; i < lines.length; i++) {
    const isPayer = lines[i].startsWith(`ПлательщикСчет=${ownAccount}`);
    const isReceipt = lines[i].startsWith(`ПолучательСчет=${ownAccount}`);
    if (!isPayer && !isReceipt) continue;
    let name = null, inn = null;
    // Имя: поле «Плательщик1»/«Получатель1» (без ИНН), иначе «Плательщик»/«Получатель».
    const nameKey = isPayer ? "Плательщик1" : "Получатель1";
    const fallbackKey = isPayer ? "Плательщик" : "Получатель";
    const innKey = isPayer ? "ПлательщикИНН" : "ПолучательИНН";
    for (let j = Math.max(0, i - 4); j <= Math.min(lines.length - 1, i + 6); j++) {
      if (lines[j].startsWith(`${innKey}=`)) inn = inn || lines[j].slice(innKey.length + 1).trim() || null;
      if (lines[j].startsWith(`${nameKey}=`)) name = name || lines[j].slice(nameKey.length + 1).trim() || null;
      if (lines[j].startsWith(`${fallbackKey}=`) && !name) {
        name = lines[j].slice(fallbackKey.length + 1).trim() || null;
      }
    }
    if (name) name = cleanupOwnerName(name);
    if (name || inn) return { name, inn };
  }
  return { name: null, inn: null };
}

function cleanupOwnerName(s) {
  // «ИНН, Название» → «Название»
  const m = /^\s*\d{10,12}\s*,\s*(.+)$/.exec(s);
  const core = m ? m[1] : s;
  return core.replace(/^["'«»\s]+/, "").replace(/["'«»\s]+$/, "").replace(/\s+/g, " ").trim() || null;
}

function splitDocumentBlocks(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (/^\s*СекцияДокумент=/.test(line)) {
      if (cur) blocks.push(cur);
      cur = { type: (line.split("=")[1] || "").trim(), lines: [line] };
      continue;
    }
    if (/^\s*КонецДокумента\s*$/.test(line) && cur) {
      cur.lines.push(line);
      blocks.push(cur);
      cur = null;
      continue;
    }
    if (cur) cur.lines.push(line);
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function parseKeyValues(linesArr) {
  const rec = {};
  for (const line of linesArr) {
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1);
    // удалить BOM/мусор с начала значения при необходимости
    val = val.replace(/^\uFEFF/, "");
    rec[key] = val.trim();
  }
  return rec;
}

function buildOp(rec, ownAccount) {
  const amount = parseAmount(rec["Сумма"]);
  if (amount == null) return null;

  const date = rec["Дата"] || rec["ДатаСписано"] || rec["ДатаПоступило"] || null;
  if (!date) return null;

  // Направление
  const payer = rec["ПлательщикСчет"] || "";
  const payee = rec["ПолучательСчет"] || "";

  let direction;
  if (ownAccount && payer === ownAccount) direction = "debit";
  else if (ownAccount && payee === ownAccount) direction = "credit";
  else {
    // fallback: если присутствует ДатаСписано (деньги ушли) -> debit
    direction = rec["ДатаСписано"] ? "debit" : "credit";
  }

  const docNumber = rec["Номер"] || null;
  const purpose = rec["НазначениеПлатежа"] || rec["КвитанцияСодержание"] || null;

  // контрагент
  let counterparty = null;
  let cInn = null;
  let cAccount = null;
  const cBank = [];
  if (direction === "debit") {
    counterparty = rec["Получатель"] || null;
    cInn = rec["ПолучательИНН"] || null;
    cAccount = payee || null;
    cBank.push(rec["ПолучательБанк1"], rec["ПолучательБанк2"]);
  } else {
    counterparty = rec["Плательщик"] || null;
    cInn = rec["ПлательщикИНН"] || null;
    cAccount = payer || null;
    cBank.push(rec["ПлательщикБанк1"], rec["ПлательщикБанк2"]);
  }
  // имя "ИНН, Название" -> оставить только название
  const cName = cleanupName(counterparty);
  const cBankName = cBank.filter(Boolean).join(" ") || null;

  let bik = null;
  if (direction === "debit" && rec["ПолучательБИК"]) bik = rec["ПолучательБИК"];
  if (direction === "credit" && rec["ПлательщикБИК"]) bik = rec["ПлательщикБИК"];

  return {
    date,
    direction,
    amount,
    counterparty: cName,
    counterpartyInn: cInn || null,
    counterpartyAccount: cAccount || null,
    ownAccount,
    bik,
    counterpartyBank: cBankName,
    docNumber,
    vo: null,
    purpose: purpose || null,
  };
}

function cleanupName(name) {
  if (!name) return null;
  // убрать ведущий ИНН: "ИНН, Название"
  const m = /^\s*\d{10,12}\s*,\s*(.+)$/.exec(name);
  const core = m ? m[1] : name;
  const cleaned = core.replace(/^["'«»\s]+/, "").replace(/["'«»\s]+$/, "");
  return cleaned || null;
}

function parseAmount(s) {
  if (s == null) return null;
  let n = s.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  return RUBS(parseFloat(n));
}

module.exports = { parse, formatId: "ce-1c" };