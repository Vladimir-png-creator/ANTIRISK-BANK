"use strict";

// Парсер выписки Озон Банка (PDF).
// Формат: строки-проводки "ДД.ММ.ГГГГ Номер Сумма Контрагент", затем блок реквизитов:
//   ИНН:, Р/С:..., БИК:..., Назначение (несколько строк).
// Направление определяется по назначению платежа. Явные признаки надёжнее
// неоднозначных: «Прочая выплата … Доход от д-ти ИП» — это списание, хотя в
// назначении есть «доход», а «Зачисление … эквайринга» — поступление.
// Остальные операции размечаются по контрольным суммам шапки (resolveDirections).
const RUBS = (n) => Math.round(n * 100) / 100;
// Имя контрагента в строке проводки может отсутствовать: тогда оно
// перенесено на следующие строки (до «ИНН:»).
const DATE_AMOUNT_RE = /^(\d{2}\.\d{2}\.\d{4})\s+(\d+)\s+([\d\s\u00A0]*\d,\d{2})(?:\s+(.+))?$/;

const CREDIT_STRONG = [
  /зачисление средств по операциям эквайринга/i,
  /перевод собственных средств с накопительного счета/i,
];
const DEBIT_STRONG = [
  /прочая выплата/i,
  /комиссия за обслуживание счета/i,
  /аренда\s/i,
  /пополнение единого налогового счета/i,
  /пополнение накопительного счета/i,
  /оплата по лицевому сч[её]ту/i,
  /по решению о взыскании/i,
  /расчеты с тст/i,
  /оплата по заказу/i,
];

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
      const date = m[1], docNumber = m[2], amount = parseAmount(m[3]), name = m[4] ? clean(m[4]) : null;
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
  for (const o of ops) delete o._ambig;

  return { ops, header, ownAccount, warnings };
}

function finishOp(cur) {
  const text = cur.rest.join(" ");
  const purpose = clean(text);
  const cls = classify(purpose);
  // Если имя контрагента не было в строке проводки, оно стоит в начале
  // продолжения — до «ИНН:» / «БИК:» / «Р/С:».
  let name = cur.name;
  if (!name) {
    const cutM = /\b(?:ИНН\s*:|БИК\s*:|Р\s*\/\s*С\s*:)/i.exec(text);
    if (cutM) name = clean(text.slice(0, cutM.index)) || null;
  }
  let inn = null, bik = null, acc = null;
  const innM = /ИНН:\s*(\d{10,12})/i.exec(text);
  if (innM) inn = innM[1];
  const bikM = /БИК:\s*(\d{9})/i.exec(text);
  if (bikM) bik = bikM[1];
  const accM = /С:(\d{20})/i.exec(text);
  if (accM) acc = accM[1];
  const op = {
    date: cur.date,
    direction: cls.dir,
    amount: cur.amount,
    counterparty: name,
    counterpartyInn: inn,
    counterpartyAccount: acc,
    ownAccount: null,
    bik,
    counterpartyBank: null,
    docNumber: cur.docNumber,
    vo: null,
    purpose,
  };
  if (cls.ambig) op._ambig = true;
  return op;
}

// Явный признак направления: strong-маркеры; если ни один не сработал —
// операция неоднозначна (предварительно списание, уточняется по контрольным суммам).
function classify(purpose) {
  const p = purpose || "";
  if (CREDIT_STRONG.some((re) => re.test(p))) return { dir: "credit", ambig: false };
  if (DEBIT_STRONG.some((re) => re.test(p))) return { dir: "debit", ambig: false };
  return { dir: "debit", ambig: true };
}

function parseHeaderSums(firstPage) {
  const m = /Поступления:\s*([\d\s\u00A0]*\d,\d{2})[\s\S]*?Расходы:\s*([\d\s\u00A0]*\d,\d{2})/i.exec(firstPage || "");
  if (!m) return null;
  return { credit: parseAmount(m[1]), debit: parseAmount(m[2]) };
}

function resolveDirections(ops, sums) {
  // Подгоняем неоднозначные операции под контрольные суммы шапки: ищем
  // подмножество их сумм, равное нехватке поступлений (задача о сумме
  // подмножеств). Перебор 2^n поэтому ограничен числом кандидатов; при
  // превышении оставляем разметку по признакам и сработает предупреждение
  // о расхождении контрольных сумм.
  const curC = RUBS(ops.filter((o) => o.direction === "credit").reduce((s, o) => s + o.amount, 0));
  const curD = RUBS(ops.filter((o) => o.direction === "debit").reduce((s, o) => s + o.amount, 0));
  if (Math.abs(curC - sums.credit) < 0.5 && Math.abs(curD - sums.debit) < 0.5) return;

  const ambiguous = ops.filter((o) => o._ambig);
  const needC = RUBS(sums.credit - curC);
  const total = RUBS(curC + curD);
  const totalOk = Math.abs(total - (sums.credit + sums.debit)) < 0.5;
  if (!ambiguous.length || needC <= 0 || !totalOk) return;
  if (ambiguous.length > 30) return;
  const target = Math.round(needC * 100);
  const nums = ambiguous.map((o) => Math.round(o.amount * 100));
  const set = subsetSum(nums, target);
  if (!set) return;
  for (let i = 0; i < ambiguous.length; i++) {
    ambiguous[i].direction = set.has(i) ? "credit" : "debit";
  }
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