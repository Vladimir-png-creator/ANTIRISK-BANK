"use strict";

// Парсер выписки Альфа-Банка (PDF).
// Блочный формат. Каждая операция начинается строкой:
//   ДД.ММ.ГГГГ Номер Сумма Контрагент
// (сумма с запятой, пробелами-разделителями групп), затем реквизиты:
//   ИНН:, Счёт:, БИК:, Банк:, многострочное назначение, тип документа.
// Направление корректируется под контрольные суммы "Обороты по дебету/кредиту".

const RUBS = (n) => Math.round(n * 100) / 100;
const BLOCK_START = /^(\d{2}\.\d{2}\.\d{4})\s+(\d+)\s+([\d\s\u00A0]*\d,\d{2})\s+(.+)$/;
// «Для зачисления на счёт…» — это исходящие выплаты работникам, а не поступление.
const CREDIT_MARKERS = [/(?<!для\s)зачислени/i, /поступлен/i, /эквайринг/i, /выручк/i, /пополн/i, /возврат/i];

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const ownAccount = detectOwnAccount(textPages[0] || "");
  const header = { bank: "АО «АЛЬФА-БАНК»", account: ownAccount };

  const ops = [];
  const blocks = splitBlocks(lines);
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  const sums = parseHeaderSums(textPages.join("\n"));
  const cap = sums ? Math.max(sums.debit || 0, sums.credit || 0) * 1.5 : Infinity;
  const cleanOps = ops.filter((o) => o.amount <= cap);
  let warnings = [];
  if (sums && cleanOps.length) { resolveDirections(cleanOps, sums); warnings = controlSumWarnings(cleanOps, sums); }

  return { ops: cleanOps, header, ownAccount, warnings };
}

function detectOwnAccount(firstPage) {
  const s = String(firstPage || "");
  const stripped = s.replace(/[^\d]/g, "");
  // первый 20-значный фрагмент после удаления всех не-цифр = счёт клиента (в шапке идёт до коррсчёта)
  const m = /(\d{20})/.exec(stripped);
  return m ? m[1] : null;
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
  const m = BLOCK_START.exec(block.first);
  if (!m) return null;
  const date = m[1];
  const docNumber = m[2];
  const amount = parseAmt(m[3]);
  if (amount == null) return null;
  let counterparty = clean(m[4]);

  const text = block.rest.join(" ");
  // реквизиты
  const innM = /ИНН:\s*(\d{10,12})/i.exec(text);
  const inn = innM ? innM[1] : null;
  const accM = /Счёт:\s*([\d\s\u00A0]+)/i.exec(text);
  const acc = accM ? accM[1].replace(/[^\d]/g, "") : null;
  const bikM = /БИК:\s*(\d{9})/i.exec(text);
  const bik = bikM ? bikM[1] : null;
  const bankM = /Банк:\s*([^\n]+)/i.exec(text);
  const bank = bankM ? clean(bankM[1]) : null;

  // назначение: строки после "Банк:" до "Платежное"/"Банковский ордер" и т.п.
  const purpose = extractPurpose(block.rest);

  const direction = isCredit(purpose) ? "credit" : "debit";

  return {
    date,
    direction,
    amount,
    counterparty,
    counterpartyInn: inn,
    counterpartyAccount: acc,
    ownAccount,
    bik,
    counterpartyBank: bank,
    docNumber,
    vo: null,
    purpose,
  };
}

function extractPurpose(restLines) {
  const lines = (restLines || []).map((l) => String(l || "").trim());
  // конец назначения — строка с видом документа ("Платежное", "Банковский", ...)
  const TERM_RE = /^(Платежное|Платёжное|Платежный|Платёжный|Банковский|Банковское|Инкассовое|Приходный)/i;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (TERM_RE.test(lines[i])) { end = i; break; }
  }
  // начало назначения — после реквизитов (ИНН/Счёт/БИК/Банк).
  // Банк может занимать несколько строк (филиал, город, УФК) — их пропускаем.
  let start = -1;
  const bankIdx = lines.findIndex((t) => /^Банк:/i.test(t));
  if (bankIdx >= 0) {
    start = bankIdx + 1;
    while (start < end && (isBankContinuation(lines[start]) || isCityAfterG(lines[start - 1], lines[start]))) start++;
  } else {
    for (let i = 0; i < end; i++) {
      if (/^ИНН:|^Счёт:|^БИК:|^Банк:/i.test(lines[i])) start = i + 1;
    }
  }
  if (start < 0) start = 0;
  const out = [];
  for (let i = start; i < end; i++) {
    const t = lines[i];
    if (!t) continue;
    if (/^ИНН:|^Счёт:|^БИК:|^Банк:/i.test(t)) continue;
    out.push(t);
  }
  return out.join(" ").trim();
}

// Город, перенесённый на отдельную строку после «…области г» («Воронеж»).
function isCityAfterG(prev, cur) {
  if (!prev || !cur) return false;
  return /(^|\s)г\.?\s*$/i.test(prev) && /^[А-ЯЁ][а-яё-]+$/.test(cur);
}

// Строка-продолжение наименования банка после "Банк: ..." (перенос строки в PDF).
function isBankContinuation(t) {
  if (!t) return false;
  if (/^(Платежное|Платёжное|Платежный|Платёжный|Банковский|Банковское|Инкассовое|Приходный)/i.test(t)) return false;
  if (/^\d|^Оплата|^ОПЛАТА|^ПО\s|^по\s|^Комисси|^Возврат|^Аванс|^АВАНС|^Госпошлина|^C\d|^Перевод|^Бухгалтерск|^Взнос|^ЕНП|^Предоплата|^ПРЕДОПЛАТА|^Доплата|^ДОПЛАТА|^Сч[её]т(?![а-яё])|^СЧ[ЕЁ]Т(?![А-ЯЁ])|^В\s*т\.ч\./i.test(t)) return false;
  if (/^(?:г\.?\s*)?[А-ЯЁ][а-яё-]+$/.test(t)) return false; // просто город на отдельной строке обрабатывается isCityAfterG
  if (/(банк|банка|сбербанк|уфк|цфо|сзгу|окц|гу\s+банка|отделени|филиал|област|кра[йя]|республик|россии|пао|втб)/i.test(t)) return true;
  // «г Москва», «г.Тула» — только город с заглавной буквы (без /i, иначе «г за мебель» ложно совпадает)
  return /(?:^|\s)г\.?\s*[А-ЯЁ]/.test(t);
}

function isCredit(p) { return p ? CREDIT_MARKERS.some((re) => re.test(p)) : false; }

function parseHeaderSums(text) {
  // "Обороты по дебету: Обороты по кредиту:" затем две суммы (с разделителем RUR/пробелом).
  const from = text.search(/Обороты\s+по\s+(дебету|кредиту):/i);
  if (from < 0) return null;
  const slice = text.slice(from, from + 250);
  const nums = [...slice.matchAll(/(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})/g)].map((x) => parseAmt(x[1]));
  if (nums.length < 2) return null;
  return { debit: nums[0], credit: nums[1] };
}

function resolveDirections(ops, sums) {
  if (!sums.debit || !sums.credit) return;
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

// Контрольные суммы выписки против разобранных проводок: если не сходятся,
// парсер не «подгоняет» молча — возвращает предупреждение для отчёта.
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

module.exports = { parse, formatId: "alfa" };