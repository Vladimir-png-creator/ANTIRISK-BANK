"use strict";

// Парсер выписки ПАО «БАНК УРАЛСИБ» (PDF).
// Формат:
//   Шапка: «Выписка по счету клиента / за период с … по …»
//          «Номер счета: 408028…», «Банк: ПАО "БАНК УРАЛСИБ" …,», 
//          «Клиент: ИП … ИНН/КИО: 366230015560», «Наименование счета: …»
//   Столбцы: № док | Дата | Дата операции | Реквизиты корреспондента
//            (Наименование | Счет | ИНН | Банк) | Дебет/Кредит Сумма | Основание
//   Строка проводки (личинно, без координат колонок из-за PDFium):
//      <№> <ДД.ММ.ГГГГ> <ДД.ММ.ГГГГ> <наим. корреспондента> <счёт-20> <ИНН> <БИК> <сумма> [назначение]
//   Наименование, счёт/ИНН/БИК/сумма и назначение могут быть многострочными.
//   Сумма с пробелом-разделителем тысяч: «1 990,00».
//   Внизу: «Обороты: <дебет> <кредит>», «Входящий/Исходящий остаток …».
//
// Направление (Дебет/Кредит) извлекается по семантике назначения и затем
// калибруется под контрольные суммы «Обороты: …» (как в alfa.cjs).

const RUBS = (n) => Math.round(n * 100) / 100;

// Строка-заглушка проводки: №  ДАТА_ДОК  ДАТА_ОПЕР  [прочее…]
// Реквизиты корреспондента и назначение могут лежать на следующих строках,
// поэтому обязательного «хвоста» в первой строке нет.
const BLOCK_START = /^(\d{1,10})\s+(\d{2}\.\d{2}\.\d{4})\s+(\d{2}\.\d{2}\.\d{4})(?:\s+(.+))?$/;

// Признаки поступления (Кредит). В основном назначаемые по семантике,
// затем корректируются под контрольные обороты.
const CREDIT_MARKERS = [
  /перечисление личных/i,
  /зачислен/i,
  /поступлен/i,
  /возврат/i,
  /пополнен/i,
  /перевод\s+с\s+нашего\s+счета\s+на\s+счет(?![А-ЯЁа-яёA-Za-z])/i,
];

// Признаки СПИСАНИЯ (Дебет). Имеют приоритет над кредитными маркерами,
// т.к. в назначение могут входить подстроки кредитных фраз («Комиссия за перевод
// на счет физ.лица», «Оплата … »).
const DEBIT_MARKERS = [
  /комисси/i,
  /оплат/i,
  /списани/i,
  /удержан/i,
  /выдач/i,
  /взнос/i,
  /налог/i,
  /^енп\./i,
  /страхов/i,
  /погаш/i,
  /возмещ/i,
  /перечисл(?:ение|ены)\s+средств\s+за(?![А-ЯЁа-яёA-Za-z])/i,
];

// Направление для строки «Перевод со счёта *X на счёт *Y»:
// кредит, если второй счёт (назначение) — наш собственный; дебет, если первый.
function directionForTransfer(purpose, ownAccount) {
  const m = /перевод\s+со\s+счёта\s+\*(\d+)\s+на\s+счёт\s+\*(\d+)/i.exec(purpose || "");
  if (!m || !ownAccount) return null;
  const ownTail = ownAccount.slice(-4);
  if (m[2] === ownTail) return "credit";   // перевод НА наш счёт
  if (m[1] === ownTail) return "debit";    // перевод С нашего счёта
  return null;
}

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const fullText = lines.join("\n");

  const header = buildHeader(textPages[0] || "");
  const ownAccount = header.account;

  const blocks = splitBlocks(lines);
  const ops = [];
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  const sums = parseTurnovers(fullText);
  let warnings = [];
  if (sums && sums.debit && sums.credit) {
    resolveDirections(ops, sums);
    warnings = controlSumWarnings(ops, sums);
  }

  return { ops, header, ownAccount, warnings };
}

function buildHeader(firstPage) {
  const lines = String(firstPage || "").split(/\r?\n/);
  let account = null, name = null, inn = null;
  for (const raw of lines) {
    const l = raw.trim();
    let m = /^Номер счета\s*:?\s*(\d{20})/i.exec(l);
    if (m) account = m[1];
    m = /^Клиент\s*:?\s*(.+)$/i.exec(l);
    if (m) {
      const rest = m[1];
      const innM = /ИНН\s*\/?\s*КИО\s*:?\s*(\d{10,12})/i.exec(rest);
      if (innM) inn = innM[1];
      name = clean(rest.replace(/ИНН\s*\/?\s*КИО\s*:?.*$/i, ""));
    }
    if (account && name) break;
  }
  return {
    bank: "ПАО «БАНК УРАЛСИБ»",
    account,
    clientName: name,
    clientInn: inn,
  };
}

function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (BLOCK_START.test(line)) {
      if (cur) blocks.push(cur);
      cur = { first: line, rest: [] };
      continue;
    }
    if (cur) cur.rest.push(line);
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function parseBlock(block, ownAccount) {
  const fm = BLOCK_START.exec(block.first);
  if (!fm) return null;
  const docNumber = fm[1];
  const date = fm[3]; // дата операции
  const headTail = (fm[4] || "").trim();

  const joined = (headTail + "\n" + block.rest.join("\n")).replace(/[ \u00A0]+/g, " ").trim();

  // Реквизиты корреспондента: счёт-20 + ИНН(10/12) + БИК-9 + сумма.
  const req = /(\d{20})\s+(\d{10,12})\s+(\d{9})\s+(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})/.exec(joined);
  if (!req) return null;
  const acc = req[1];
  const inn = req[2];
  const bik = req[3];
  const amount = parseAmt(req[4]);
  if (amount == null) return null;

  // Контрагент: всё до реквизитов.
  const nameText = joined.slice(0, req.index).trim();
  const counterparty = clean(nameText) || null;

  // Назначение: всё после суммы до конца блока.
  const afterAmt = joined.slice(req.index + req[0].length);
  const purpose = clean(afterAmt);

  const tf = directionForTransfer(purpose, ownAccount);
  let direction;
  if (tf) direction = tf;
  else if (isDebit(purpose)) direction = "debit";
  else direction = isCredit(purpose) ? "credit" : "debit";

  return {
    date,
    direction,
    amount,
    counterparty,
    counterpartyInn: inn,
    counterpartyAccount: acc,
    ownAccount,
    bik,
    counterpartyBank: null,
    docNumber,
    vo: null,
    purpose,
  };
}

function isCredit(p) { return p ? CREDIT_MARKERS.some((re) => re.test(p)) : false; }
function isDebit(p) { return p ? DEBIT_MARKERS.some((re) => re.test(p)) : false; }

// «Обороты: 3 259 655,68 3 259 257,36» — дебет, кредит.
function parseTurnovers(text) {
  const m = /Обороты\s*:?\s*(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})\s+(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})/i.exec(text);
  if (!m) return null;
  return { debit: parseAmt(m[1]), credit: parseAmt(m[2]) };
}

function resolveDirections(ops, sums) {
  const targetC = sums.credit;
  if (Math.abs(sumOf(ops, "credit") - targetC) < 0.5) return;
  for (let iter = 0; iter < ops.length * 3; iter++) {
    const cur = sumOf(ops, "credit");
    if (Math.abs(cur - targetC) < 0.5) break;
    let bestDelta = 0, bestOp = null, bestFlip = null;
    for (const o of ops) {
      for (const flip of ["credit", "debit"]) {
        if (o.direction === flip) continue;
        const after = Math.abs(targetC - (cur + (flip === "credit" ? o.amount : -o.amount)));
        const delta = Math.abs(targetC - cur) - after;
        if (delta > bestDelta) { bestDelta = delta; bestOp = o; bestFlip = flip; }
      }
    }
    if (!bestOp || bestDelta <= 0) break;
    bestOp.direction = bestFlip;
  }
}

function sumOf(ops, dir) { return ops.filter((o) => o.direction === dir).reduce((s, o) => s + o.amount, 0); }
function parseAmt(s) { const n = s.replace(/[ \u00A0]/g, "").replace(",", "."); return /^\d+(\.\d{1,2})?$/.test(n) ? RUBS(parseFloat(n)) : null; }
function flatten(textPages) { const out = []; for (const p of textPages) { for (let raw of String(p || "").split("\n")) { const line = raw.replace(/\r/g, "").trim(); if (!line) continue; out.push(line.replace(/[ \u00A0]+/g, " ")); } } return out; }
function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }

function controlSumWarnings(ops, sums) {
  if (!sums) return [];
  const sum = (dir) => ops.filter((o) => o.direction === dir).reduce((s, o) => s + o.amount, 0);
  const fmt = (n) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(n);
  const out = [];
  if (sums.credit != null && Math.abs(sum("credit") - sums.credit) >= 0.5) out.push(`поступления: по выписке ${fmt(sums.credit)} ₽, разобрано ${fmt(sum("credit"))} ₽ (расхождение ${fmt(sum("credit") - sums.credit)} ₽)`);
  if (sums.debit != null && Math.abs(sum("debit") - sums.debit) >= 0.5) out.push(`списания: по выписке ${fmt(sums.debit)} ₽, разобрано ${fmt(sum("debit"))} ₽ (расхождение ${fmt(sum("debit") - sums.debit)} ₽)`);
  if (!out.length) return [];
  return ["Контрольные суммы выписки не совпадают с разобранными проводками: " + out.join("; ") + ". Возможна неполная выписка — проверьте исходный файл."];
}

module.exports = { parse, formatId: "uralsib" };