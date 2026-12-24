"use strict";

// Парсер выписки Райффайзенбанка (PDF).
// Табличный формат с рубрикацией 1..11:
//   № | Дата операц. | Дата валютир. | Вид | № документа | Реквизиты корреспондента |
//     Наименование | Счёт | Банк | Дебет | Кредит | Назначение
// В извлечённом тексте блок операции начинается строкой:
//   "№ дата дата вид номердок Наименование..."
// Далее идут строки реквизитов, ИНН, и строка с набором "Счёт БИК Сумма Назначение".
// Направление определяется по виду операции с последующей подгонкой под
// суммарные обороты Debit/Credit из шапки ("Обороты / Turnover ... ...").

const RUBS = (n) => Math.round(n * 100) / 100;
// сумма в тексте Райффайзена — десятичная с запятой НЕТ, с точкой: "1 650.00", "19 160.00"
const AMT = /(\d{1,3}(?:[ \u00A0]?\d{3})*\.\d{2})/;
const BLOCK_START = /^(\d{1,4})\s+(\d{2}\.\d{2}\.\d{4})\s+(\d{2}\.\d{2}\.\d{4})\s+(\d{1,3})\s+(\d+)\s+(.+)$/;

// Виды: 01 - платёж/поступление, 17 - комиссия/плата (обычно расход)
function guessByType(typeStr) {
  const t = parseInt(typeStr, 10);
  if (t === 17) return "debit";
  return null; // неоднозначно
}

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const header = { bank: "АО «Райффайзенбанк»" };
  const ownAccount = detectOwnAccount(textPages[0] || "");

  const ops = [];
  const blocks = splitBlocks(lines);
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  const sums = parseHeaderSums(textPages.join("\n"));
  let warnings = [];
  if (sums && ops.length) { resolveDirections(ops, sums); warnings = controlSumWarnings(ops, sums); }

  return { ops, header, ownAccount, warnings };
}

function detectOwnAccount(firstPage) {
  const m = /Номер счета \/ Account number:\s*(\d{20})/i.exec(firstPage || "");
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
  const date = m[2];
  const type = m[4];
  const docNumber = m[5];

  const text = block.rest.join(" ");

  const innM = /ИНН:\s*(\d{10,12})/i.exec(text);
  const inn = innM ? innM[1] : null;

  // Строка со счётом/БИК/суммой/назначением: "40702810326270000740 046015207 19 160.00 оплата..."
  const accM = /\b(\d{20})\s+(\d{9})\s+(\d[\d\s]*\d\.\d{2})\s+(.+)$/.exec(text);
  let amount = null, purpose = null, counterpartyAccount = null, bik = null;
  if (accM) {
    counterpartyAccount = accM[1];
    bik = accM[2];
    amount = parseAmt(accM[3]);
    purpose = clean(accM[4]);
  }

  const counterparty = extractName(block.first, block.rest);

  let direction = guessByType(type) || (amount != null ? (isCreditPurpose(purpose || "") ? "credit" : "debit") : null);
  if (amount == null) return null;
  if (direction == null) direction = "debit";

  return {
    date,
    direction,
    amount,
    counterparty,
    counterpartyInn: inn,
    counterpartyAccount,
    ownAccount,
    bik,
    counterpartyBank: null,
    docNumber,
    vo: type,
    purpose,
  };
}

function extractName(first, rest) {
  // имя — после номера документа в первой строке, может продолжиться в реквизитах
  let name = first.replace(BLOCK_START, "$6").trim();
  const parts = [];
  for (const line of rest) {
    const t = line.trim();
    if (/^ИНН:/i.test(t)) break;
    if (/\b\d{20}\s+\d{9}\s+/.test(t)) break;
    if (!t) continue;
    parts.push(t);
  }
  const joined = clean(name + " " + parts.join(" "));
  // убрать хвост "ИНН:..."
  return joined.replace(/[,;]?\s*ИНН:.*$/i, "").trim() || null;
}

function isCreditPurpose(p) {
  return /зачислени|поступил|возврат|выручк/i.test(p);
}

function parseHeaderSums(firstPage) {
  // Обороты / Turnover 1 175 549.59 1 128 390.00
  const m = /Обороты\s*\/\s*Turnover\s+([\d\s\u00A0]*\d\.\d{2})\s+([\d\s\u00A0]*\d\.\d{2})/i.exec(firstPage || "");
  if (!m) return null;
  return { debit: parseAmt(m[1]), credit: parseAmt(m[2]) };
}

function resolveDirections(ops, sums) {
  if (!sums.debit || !sums.credit) return;
  const targetC = sums.credit;
  const sumC = () => sumOf(ops, "credit");
  let cur = sumC();
  if (Math.abs(cur - targetC) < 0.5) return;

  const order = ["credit", "debit"];
  // Итеративное улучшение: пока есть выгода, переключаем операцию,
  // сильнее всего приближающую кредитную сумму к целевой.
  for (let iter = 0; iter < ops.length * 2; iter++) {
    cur = sumC();
    if (Math.abs(cur - targetC) < 0.5) break;
    let bestDelta = 0, bestOp = null, bestFlip = null;
    for (const o of ops) {
      for (const flip of order) {
        if (o.direction === flip) continue;
        const candidate = targetC - (cur + (flip === "credit" ? o.amount : -o.amount));
        const before = Math.abs(targetC - cur);
        const after = Math.abs(candidate);
        const delta = before - after;
        if (delta > bestDelta) { bestDelta = delta; bestOp = o; bestFlip = flip; }
      }
    }
    if (!bestOp || bestDelta <= 0) break;
    bestOp.direction = bestFlip;
  }
}

function sumOf(ops, dir) {
  return ops.filter((o) => o.direction === dir).reduce((s, o) => s + o.amount, 0);
}

function subsetClose(items, target) {
  if (!items.length || target <= 0) return null;
  let best=null, bestDiff=Infinity;
  const rec=(i,sum,arr)=>{ if(i>=items.length){const d=Math.abs(sum-target); if(d<bestDiff){bestDiff=d;best=arr.slice();} return;} rec(i+1,sum,arr); rec(i+1,sum+items[i].amount,arr.concat(items[i])); };
  rec(0,0,[]);
  return best!==null && bestDiff<2 ? best : null;
}

function parseAmt(s){ return RUBS(parseFloat(s.replace(/[ \u00A0]/g,""))); }
function flatten(textPages){ const out=[]; for(const p of textPages){ for(let raw of String(p||"").split("\n")){ const line=raw.replace(/\r/g,"").trim(); if(!line) continue; out.push(line.replace(/[ \u00A0]+/g," ")); } } return out; }
function clean(s){ return String(s||"").replace(/\s+/g," ").trim(); }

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

module.exports = { parse, formatId: "raiffeisen" };