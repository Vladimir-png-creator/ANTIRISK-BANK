"use strict";

// Парсер выписки АО «ЮниКредит Банк» (PDF, двуязычный формат
// «ВЫПИСКА ИЗ ЛИЦЕВОГО СЧЕТА / STATEMENT OF ACCOUNT»).
//
// Каждая страница: шапка (счёт, владелец) и блоки операций:
//   «N дата», № документа, референс, «корр. счёт + ИНН», счёт, БИК,
//   наименование контрагента, сумма, назначение платежа.
// Направление (дебет/кредит) в тексте не передаётся: в конце страницы (или
// последней страницы дня при переносе на следующую) печатается
// «Итого обороты по дебету/кредиту / Total debit/credit turnover: D / C».
// Направления определяем подгонкой сумм операций под эти итоги.

const BLOCK_START = /^(\d+)\s+(\d{2}\.\d{2}\.\d{4})$/;
const AMT_RE = /\d{1,3}(?:\.\d{3})*,\d{2}/;

function parse(textPages, meta) {
  const pages = (Array.isArray(textPages) ? textPages : [textPages]).map((p) => String(p || ""));
  const first = pages[0] || "";
  const header = { bank: "АО «ЮниКредит Банк»" };

  const accM = /Номер\s+счета\s*\/\s*Account\s*No:\s*([\d.\s]+)/i.exec(first);
  if (accM) header.account = accM[1].replace(/[^\d]/g, "");
  const nameM = /Владелец\s+счета\s*\/\s*Account\s+holder:\s*(.+?)\s+Валюта\s+счета/i.exec(first);
  if (nameM) header.clientName = clean(nameM[1]);

  // Период: первая и последняя дата из заголовков «ЗА / ON dd.mm.yyyy».
  const zDates = [];
  for (const page of pages) {
    const zm = /ЗА\s*\/\s*ON\s+(\d{2}\.\d{2}\.\d{4})/i.exec(page);
    if (zm) zDates.push(zm[1]);
  }
  if (zDates.length) {
    const a = zDates[0], b = zDates[zDates.length - 1];
    header.period = a !== b ? `${a} – ${b}` : a;
  }

  const ownAccount = header.account || null;
  const ops = [];
  let pending = []; // операции текущего дня, ждущие итогов страницы
  let totalDebit = 0, totalCredit = 0, sawTotals = false;

  for (const page of pages) {
    const lines = page.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const blocks = [];
    let cur = null;
    for (const line of lines) {
      if (BLOCK_START.test(line)) {
        if (cur) blocks.push(cur);
        cur = [line];
      } else if (cur) cur.push(line);
    }
    if (cur) blocks.push(cur);

    for (const b of blocks) {
      const op = parseBlock(b, ownAccount);
      if (op) pending.push(op);
    }

    const totM = /Итого\s+обороты[^:]*:\s*([\d\s.,]+?)\s*\/\s*([\d\s.,]+)/i.exec(page);
    if (totM) {
      const dT = parseAmt(totM[1]);
      const cT = parseAmt(totM[2]);
      if (dT != null && cT != null) {
        sawTotals = true;
        resolveDirections(pending, dT, cT);
        totalDebit = RUBS(totalDebit + dT);
        totalCredit = RUBS(totalCredit + cT);
      }
      for (const o of pending) ops.push(o);
      pending = [];
    }
  }
  for (const o of pending) ops.push(o);

  const warnings = controlSumWarnings(ops, sawTotals ? { debit: totalDebit, credit: totalCredit } : null);
  if (pending.length) warnings.push("У части операций нет итоговой строки «Итого обороты» — направление (дебет/кредит) могло быть определено неверно.");

  return { ops, header, ownAccount, warnings };
}

function parseBlock(lines, ownAccount) {
  const m = BLOCK_START.exec(lines[0]);
  if (!m) return null;
  const date = m[2];
  const rest = lines.slice(1);

  let i = 0;
  let docNumber = null, ref = null, inn = null, acc = null, bik = null;
  // № расч. док. и референс (цифры или буквенно-цифровой код)
  if (i < rest.length && /^[0-9A-Za-z]{1,24}$/.test(rest[i])) { docNumber = rest[i]; i++; }
  if (i < rest.length && /^[0-9A-Za-z]{1,24}$/.test(rest[i])) { ref = rest[i]; i++; }
  // «корр. счёт [ИНН]»
  if (i < rest.length) {
    const cm = /^(\d{20})(?:\s+(\d{10}|\d{12}))?$/.exec(rest[i]);
    if (cm) { inn = cm[2] || null; i++; }
  }
  if (i < rest.length && /^\d{20}$/.test(rest[i])) { acc = rest[i]; i++; }
  if (i < rest.length && /^\d{9}$/.test(rest[i])) { bik = rest[i]; i++; }

  const text = rest.slice(i).join(" ");
  const am = AMT_RE.exec(text);
  if (!am) return null;
  const amount = parseAmt(am[0]);
  if (amount == null) return null;
  const counterparty = clean(text.slice(0, am.index));
  const purpose = clean(text.slice(am.index + am[0].length));

  return {
    date,
    direction: "debit", // уточняется по итогам страницы (resolveDirections)
    amount,
    counterparty: counterparty || null,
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

// Распределяет операции страницы (дня) на дебет/кредит так, чтобы итоги
// совпали с «Итого обороты по дебету/кредиту». Кредитовые — подмножество
// операций с суммой, равной кредитному итогу (задача о сумме подмножеств).
function resolveDirections(ops, debitTotal, creditTotal) {
  if (!ops.length) return;
  const dC = Math.round(debitTotal * 100);
  const cC = Math.round(creditTotal * 100);
  if (cC === 0) { for (const o of ops) o.direction = "debit"; return; }
  if (dC === 0) { for (const o of ops) o.direction = "credit"; return; }
  const cents = ops.map((o) => Math.round(o.amount * 100));
  const sumAll = cents.reduce((a, b) => a + b, 0);
  if (sumAll !== dC + cC) return; // не сходится — оставляем как есть
  const set = subsetSum(cents, cC);
  if (!set) return;
  ops.forEach((o, idx) => { o.direction = set.has(idx) ? "credit" : "debit"; });
}

// Meet-in-the-middle поиск подмножества с заданной суммой (в копейках).
function subsetSum(nums, target) {
  const n = nums.length;
  const lenA = n >> 1;
  const A = nums.slice(0, lenA);
  const B = nums.slice(lenA);
  const sumsA = new Map();
  for (let mask = 0; mask < (1 << A.length); mask++) {
    let s = 0;
    for (let i = 0; i < A.length; i++) if (mask & (1 << i)) s += A[i];
    if (s <= target && !sumsA.has(s)) sumsA.set(s, mask);
  }
  for (let mask = 0; mask < (1 << B.length); mask++) {
    let s = 0;
    for (let i = 0; i < B.length; i++) if (mask & (1 << i)) s += B[i];
    if (s > target) continue;
    const need = target - s;
    if (sumsA.has(need)) {
      const ma = sumsA.get(need);
      const out = new Set();
      for (let i = 0; i < A.length; i++) if (ma & (1 << i)) out.add(i);
      for (let i = 0; i < B.length; i++) if (mask & (1 << i)) out.add(lenA + i);
      return out;
    }
  }
  return null;
}

function controlSumWarnings(ops, sums) {
  if (!sums) return [];
  const sum = (dir) => ops.filter((o) => o.direction === dir).reduce((s, o) => s + o.amount, 0);
  const fmt = (n) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(n);
  const out = [];
  if (Math.abs(sum("credit") - sums.credit) >= 0.5) out.push(`поступления: по выписке ${fmt(sums.credit)} ₽, разобрано ${fmt(sum("credit"))} ₽ (расхождение ${fmt(sum("credit") - sums.credit)} ₽)`);
  if (Math.abs(sum("debit") - sums.debit) >= 0.5) out.push(`списания: по выписке ${fmt(sums.debit)} ₽, разобрано ${fmt(sum("debit"))} ₽ (расхождение ${fmt(sum("debit") - sums.debit)} ₽)`);
  if (!out.length) return [];
  return ["Контрольные суммы выписки не совпадают с разобранными проводками: " + out.join("; ") + ". Возможна неполная выписка — проверьте исходный файл."];
}

function parseAmt(s) {
  if (s == null) return null;
  const n = String(s).replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(n)) return null;
  return RUBS(parseFloat(n));
}

function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }

function RUBS(n) { return Math.round(n * 100) / 100; }

module.exports = { parse, formatId: "unicredit" };
