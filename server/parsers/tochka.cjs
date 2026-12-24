"use strict";

// Парсер выписки Банка Точка (PDF).
// Блочный формат: каждая операция начинается со строки "Номер Контрагент",
// далее реквизиты (ИНН, БИК, Счёт) и многострочное назначение, в конце блока —
// сумма (число с запятой).
// Направление (поступление/списание) определяется по маркерам назначения и
// подгоняется под контрольные суммы Поступления/Расходы из шапки.

const RUBS = (n) => Math.round(n * 100) / 100;
const NUMSTR = /^(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})$/;

const CREDIT_MARKERS = [/зачислени/i, /поступил/i, /возврат/i, /доход/i];

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const header = { bank: "ООО «Банк Точка»" };
  const ownAccount = detectOwnAccount(textPages[0] || "");

  const ops = [];
  const blocks = splitBlocks(lines);
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  // Подгонка направления под контрольные суммы
  const sums = parseHeaderSums(textPages[0] || "");
  let warnings = [];
  if (sums && ops.length) { resolveDirections(ops, sums); warnings = controlSumWarnings(ops, sums); }

  return { ops, header, ownAccount, warnings };
}

function detectOwnAccount(firstPage) {
  const m = /Счёт\s+(\d{20})/i.exec(firstPage || "");
  return m ? m[1] : null;
}

function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    // блок начинается со строки "Номер Имя" (номер до 8 цифр, затем буквенное имя)
    if (/^\d{1,8}[ \u00A0]+[А-ЯЁA-Z«"]/.test(line)) {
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
  const m = /^(\d+)\s+(.+)$/.exec(block.first);
  if (!m) return null;
  const docNumber = m[1];
  const nameStart = clean(m[2]);

  const text = block.rest.join(" ");
  const purpose = clean(text);

  let inn = null, bik = null, acc = null;
  const innM = /ИНН:\s*(\d{10,12})/i.exec(text); if (innM) inn = innM[1];
  const bikM = /БИК:\s*(\d{9})/i.exec(text); if (bikM) bik = bikM[1];
  const accM = /Счёт:\s*(\d{20})/i.exec(text); if (accM) acc = accM[1];

  // сумма: последнее отдельное число с запятой в строках rest
  const amount = dialogAmount(block.rest, text);
  if (amount == null) return null;

  const direction = isCredit(purpose) ? "credit" : "debit";

  // контрагент: может продолжиться в первой строке rest если реквизиты после
  const counterparty = nameStart || null;

  return {
    date: null,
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

function dialogAmount(restLines, joinedText) {
  // Ищем сумму как последнюю сумму-число в блоке
  let found = null;
  for (const line of restLines) {
    const t = line.trim();
    if (NUMSTR.test(t)) found = parseNum(t);
  }
  if (found != null) return found;
  // fallback: единственная сумма в тексте
  const all = [...joinedText.matchAll(/(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})/g)].map(x=>parseNum(x[1]));
  return all.length ? all[all.length-1] : null;
}

function parseNum(s) { return RUBS(parseFloat(s.replace(/[ \u00A0]/g,"").replace(",","."))); }
function isCredit(p) { return p? CREDIT_MARKERS.some(re=>re.test(p)) : false; }

function parseHeaderSums(firstPage) {
  const s = firstPage || "";
  const cM = /Поступления\s*\+?\s*([\d\s\u00A0]*\d(?:,\d{2})?)/i.exec(s);
  const dM = /Расходы\s*-?\s*([\d\s\u00A0]*\d(?:,\d{2})?)/i.exec(s);
  if (!cM && !dM) return null;
  const p = (x)=> x? parseFloat(x.replace(/[ \u00A0]/g,"").replace(",",".")) : 0;
  return { credit: cM? p(cM[1]) : null, debit: dM? p(dM[1]) : null };
}

function resolveDirections(ops, sums) {
  let curC = ops.filter(o=>o.direction==="credit").reduce((s,o)=>s+o.amount,0);
  let curD = ops.filter(o=>o.direction==="debit").reduce((s,o)=>s+o.amount,0);
  if (sums.credit != null && Math.abs(curC - sums.credit) < 0.5) {
    // уже сошлось; но если debit расходится, поправим
  }
  const ambiguous = ops.filter(o=>o.direction==="debit" && !/зачислени|поступил|возврат/i.test(o.purpose||""));
  let needC = (sums.credit != null) ? RUBS(sums.credit - curC) : null;
  let needD = (sums.debit != null) ? RUBS(sums.debit - curD) : null;
  let target = null;
  if (needC != null && Math.abs(needC) > 0.5) target = needC;
  else if (needD != null && Math.abs(needD) > 0.5) target = -needD;
  if (target == null) return;
  const subset = subsetClose(ambiguous, Math.abs(target));
  if (subset) {
    const set = new Set(subset);
    for (const o of ambiguous) if (set.has(o)) o.direction = target>0 ? "credit" : "debit";
  }
}

function subsetClose(items, target) {
  if (!items.length || target <= 0) return null;
  let best = null, bestDiff = Infinity;
  const rec = (i, sum, arr) => {
    if (i >= items.length) { const d = Math.abs(sum-target); if (d<bestDiff){bestDiff=d;best=arr.slice();} return; }
    rec(i+1, sum, arr); rec(i+1, sum+items[i].amount, arr.concat(items[i]));
  };
  rec(0,0,[]);
  return best !== null && bestDiff < 2 ? best : null;
}

function flatten(textPages) {
  const out = [];
  for (const page of textPages) {
    for (let raw of String(page||"").split("\n")) {
      const line = raw.replace(/\r/g,"").trim();
      if (!line) continue;
      out.push(line.replace(/[ \u00A0]+/g," "));
    }
  }
  return out;
}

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

module.exports = { parse, formatId: "tochka" };