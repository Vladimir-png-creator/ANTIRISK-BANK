"use strict";

// Парсер выписки Т-Банка (АО «ТБанк», бывш. Тинькофф) (PDF).
// Блочный формат. Каждая операция начинается строкой:
//   ДД.ММ.ГГГГ Вид: N
// Далее поля (Номер, Дата, ИНН/КПП, Счёт, БИК, Банк, К/С), многострочное
// содержание операции и сумма (число с плавающей точкой) в конце блока.
// Направление (поступление/списание) определяется по маркерам содержания и
// корректируется под контрольные суммы "Обороты по дебету/кредиту".

const RUBS = (n) => Math.round(n * 100) / 100;
const BLOCK_START = /^(\d{2}\.\d{2}\.\d{4})\s+Вид:\s*(\d+)\s*$/;
const CREDIT_MARKERS = [/зачислени/i, /поступлен/i, /эквайринг/i, /возврат/i, /выручк/i, /пополнени/i];

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const ownAccount = detectOwnAccount(textPages[0] || "");
  const header = { bank: "АО «ТБанк»", account: ownAccount };

  const ops = [];
  const blocks = splitBlocks(lines);
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  const sums = parseHeaderSums(textPages.join("\n"));
  // Отбрасываем заведомо испорченные операции (сумма больше контрольного оборота)
  const cap = sums ? (Math.max(sums.debit || 0, sums.credit || 0)) * 1.5 : Infinity;
  const cleanOps = ops.filter((o) => o.amount <= cap);
  let warnings = [];
  if (sums && cleanOps.length) { resolveDirections(cleanOps, sums); warnings = controlSumWarnings(cleanOps, sums); }

  return { ops: cleanOps, header, ownAccount, warnings };
}

function detectOwnAccount(firstPage) {
  const m = /Выписка по счету №\s*(\d{20})/i.exec(firstPage || "");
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
  const vo = m[2];

  const text = block.rest.join("\n");
  // поля
  const docM = /Номер:\s*(\d+)/i.exec(text);
  const docNumber = docM ? docM[1] : null;
  const innM = /ИНН\/КПП:\s*(\d{10,12})/i.exec(text);
  const inn = innM ? innM[1] : null;
  const accM = /Счёт:\s*(\d{20})/i.exec(text);
  const acc = accM ? accM[1] : null;
  const bikM = /БИК:\s*(\d{9})/i.exec(text);
  const bik = bikM ? bikM[1] : null;
  const bankM = /Банк:\s*([^\n]+)/i.exec(text);
  const bank = bankM ? clean(bankM[1]) : null;

  // Сумма операции — строка с числом сразу после «Дата операции: …».
  // (Раньше бралась последняя сумма блока — ломалось, когда следом шёл «Остаток…»/следующий блок.)
  let amount = null;
  const opDateIdx = block.rest.findIndex((l) => /^Дата операции\s*:/i.test(l.trim()));
  if (opDateIdx >= 0) {
    for (let i = opDateIdx + 1; i < block.rest.length; i++) {
      const t = block.rest[i].trim();
      if (!t) continue;
      if (/^(Остаток|Обороты|Всего|Итого)/i.test(t)) break;
      const m = /^(\d{1,3}(?:[ \u00A0]?\d{3})*\.\d{2})$/.exec(t);
      if (m) { amount = parseAmt(m[1]); break; }
      break;
    }
  }
  // Fallback для выписок без строки «Дата операции»: последняя сумма блока.
  if (amount == null && opDateIdx < 0) {
    for (let i = block.rest.length - 1; i >= 0; i--) {
      const t = block.rest[i].trim();
      if (!t) continue;
      if (/^(Остаток|Обороты|Всего|Итого)/i.test(t)) continue;
      const nums = t.match(/(\d{1,3}(?:[ \u00A0]?\d{3})*\.\d{2})/);
      if (nums) { amount = parseAmt(nums[1]); break; }
    }
  }
  if (amount == null) return null;

  // содержание: всё, кроме известных полей и "Остаток..." строк
  const content = extractContent(block.rest);
  const purpose = content;

  let counterparty = null;
  const firstRest = block.rest.find((l) => l.trim() && !/^(Номер|Дата|ИНН\/КПП|Счёт|БИК|Банк|К\/С|Дата операции|Остаток)/i.test(l.trim()));
  counterparty = firstRest ? clean(firstRest) : null;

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
    vo,
    purpose,
  };
}

function extractContent(restLines) {
  // Содержание операции идёт после реквизитов («К/С: …») и до «Дата операции: …»;
  // ниже «Дата операции» — сумма, остатки, обороты и приложения к выписке (ордера/платёжки).
  const out = [];
  const hasKs = restLines.some((l) => /^К\/С:/i.test(l.trim()));
  let started = !hasKs;
  for (const l of restLines) {
    const t = l.trim();
    if (!t) continue;
    if (/^К\/С:/i.test(t)) { started = true; continue; }
    if (/^Дата операции\s*:/i.test(t)) break;
    if (!started) continue;
    if (/^(Остаток|Обороты|Итого|Всего)/i.test(t)) break;
    if (/^(Номер|Дата|ИНН\/КПП|Счёт:|БИК:|Банк:|К\/С:)/i.test(t)) continue;
    if (/^\d{1,3}(?:[ \u00A0]?\d{3})*\.\d{2}$/.test(t)) continue; // сумма
    if (/^\d{1,3}$/.test(t)) continue; // номер страницы
    out.push(t);
  }
  return out.join(" ");
}

function isCredit(p) { return p ? CREDIT_MARKERS.some((re) => re.test(p)) : false; }

function parseHeaderSums(text) {
  const d = /Обороты по дебету:\s*([\d\s\u00A0]*\d\.\d{2})/i.exec(text);
  const c = /Обороты по кредиту:\s*([\d\s\u00A0]*\d\.\d{2})/i.exec(text);
  if (!d && !c) return null;
  return { debit: d ? parseAmt(d[1]) : null, credit: c ? parseAmt(c[1]) : null };
}

function resolveDirections(ops, sums) {
  if (!sums.debit || !sums.credit) return;
  const targetC = sums.credit;
  const sumC = () => sumOf(ops, "credit");
  if (Math.abs(sumC() - targetC) < 0.5) return;
  for (let iter = 0; iter < ops.length * 3; iter++) {
    const cur = sumC();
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
function parseAmt(s) { return RUBS(parseFloat(s.replace(/[ \u00A0]/g, ""))); }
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

module.exports = { parse, formatId: "tbank" };