"use strict";

// Парсер выписки Озон Банка (PDF).
// Формат: строки-проводки "ДД.ММ.ГГГГ Номер Сумма Контрагент", затем блок реквизитов:
//   ИНН:, Р/С:..., БИК:..., Назначение (несколько строк).
// Направление определяется по назначению платежа:
//   поступление (credit)  -> "зачислени", "доход", "поступило", "возврат"
//   списание (debit)      -> "прочая выплата", "оплата", "комиссия", "перевод", и пр.

const RUBS = (n) => Math.round(n * 100) / 100;
const DATE_AMOUNT_RE = /^(\d{2}\.\d{2}\.\d{4})\s+(\d+)\s+([\d\s\u00A0]*\d,\d{2})\s+(.+)$/;

const CREDIT_MARKERS = [/зачислени/i, /доход от/i, /поступил/i, /возврат/i, /поступления/i];

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const header = { bank: "ООО «ОЗОН БАНК»" };
  const ownAccount = null;

  const ops = [];
  let cur = null;
  for (const line of lines) {
    const m = DATE_AMOUNT_RE.exec(line);
    if (m) {
      if (cur) { const op = finishOp(cur); if (op) ops.push(op); }
      const date = m[1], docNumber = m[2], amount = parseAmount(m[3]), name = clean(m[4]);
      cur = { date, docNumber, amount, name, rest: [] };
      continue;
    }
    if (cur) cur.rest.push(line);
  }
  if (cur) { const op = finishOp(cur); if (op) ops.push(op); }

  // Сопоставить с контрольными суммами поступлений/расходов из шапки.
  const sums = parseHeaderSums(textPages[0] || "");
  let warnings = [];
  if (sums && ops.length) { resolveDirections(ops, sums); warnings = controlSumWarnings(ops, sums); }

  return { ops, header, ownAccount, warnings };
}

function finishOp(cur) {
  const text = cur.rest.join(" ");
  const purpose = clean(text);
  const direction = isCredit(purpose) ? "credit" : "debit";
  let inn = null, bik = null, acc = null;
  const innM = /ИНН:\s*(\d{10,12})/i.exec(text);
  if (innM) inn = innM[1];
  const bikM = /БИК:\s*(\d{9})/i.exec(text);
  if (bikM) bik = bikM[1];
  const accM = /С:(\d{20})/i.exec(text);
  if (accM) acc = accM[1];
  return {
    date: cur.date,
    direction,
    amount: cur.amount,
    counterparty: cur.name || null,
    counterpartyInn: inn,
    counterpartyAccount: acc,
    ownAccount: null,
    bik,
    counterpartyBank: null,
    docNumber: cur.docNumber,
    vo: null,
    purpose,
  };
}

function isCredit(purpose) {
  if (!purpose) return false;
  return CREDIT_MARKERS.some((re) => re.test(purpose));
}

function parseHeaderSums(firstPage) {
  const m = /Поступления:\s*([\d\s\u00A0]*\d,\d{2})[\s\S]*?Расходы:\s*([\d\s\u00A0]*\d,\d{2})/i.exec(firstPage || "");
  if (!m) return null;
  return { credit: parseAmount(m[1]), debit: parseAmount(m[2]) };
}

function resolveDirections(ops, sums) {
  // Метод: переберём операции, где признак неочевидный, и подгоним под контрольные суммы.
  // Сначала вычислим текущие суммы по маркерам.
  let curC = ops.filter((o) => o.direction === "credit").reduce((s, o) => s + o.amount, 0);
  let curD = ops.filter((o) => o.direction === "debit").reduce((s, o) => s + o.amount, 0);
  if (Math.abs(curC - sums.credit) < 0.5 && Math.abs(curD - sums.debit) < 0.5) return;

  // Переберём кандидатов с неоднозначным маркером (нет маркера кредита).
  const ambiguous = ops.filter((o) => o.direction === "debit" && !/зачислени|доход|поступил/i.test(o.purpose || ""));
  const needC = RUBS(sums.credit - curC);
  const needD = RUBS(sums.debit - curD);
  // попробуем группу операций, сумма которых близка к нехватке
  let found = null;
  subsetClose(ambiguous, needC, (subset) => { found = subset; });
  if (found) {
    const idSet = new Set(found.map((o) => o));
    for (const o of ambiguous) {
      if (idSet.has(o)) { o.direction = "credit"; curC += o.amount; curD -= o.amount; }
    }
  }
}

function subsetClose(items, target, callback) {
  // Грубая жадная эвристика для небольшого числа операций
  if (!items.length || target <= 0) return null;
  let best = null, bestDiff = Infinity;
  const rec = (i, sum, arr) => {
    if (i >= items.length) {
      const diff = Math.abs(sum - target);
      if (diff < bestDiff) { bestDiff = diff; best = arr.slice(); }
      return;
    }
    rec(i + 1, sum, arr);
    rec(i + 1, sum + items[i].amount, arr.concat(items[i]));
  };
  rec(0, 0, []);
  if (best) return callback(best, bestDiff);
  return null;
}

function flatten(textPages) {
  const out = [];
  for (const page of textPages) {
    for (let raw of String(page || "").split("\n")) {
      const line = raw.replace(/\r/g, "").trim();
      if (!line) continue;
      out.push(line.replace(/[ \u00A0]+/g, " "));
    }
  }
  return out;
}

function parseAmount(s) {
  return RUBS(parseFloat(s.replace(/[ \u00A0]/g, "").replace(",", ".")));
}

function clean(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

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

module.exports = { parse, formatId: "ozon" };