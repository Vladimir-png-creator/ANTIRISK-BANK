"use strict";

// Парсер выписки банка ВТБ (PDF).
// Вход: текст страниц из pdf.cjs. Формат табличный:
//   Дата № ВО ИНН БИК Счёт Наименование ... Дебет Кредит Назначение
// Название контрагента может занимать несколько строк (перечисленных через \n),
// а пара сумм (Дебет/Кредит) стоит в конце блока, перед назначением платежа.
//
// Логика: ищем строки-проводки, начинающиеся с даты ДД.ММ.ГГГГ и далее содержащие
// номер документа и ВО. Всё после счёта (20 цифр) до пары сумм — наименование.
// Из двух сумм: первая = Дебет, вторая = Кредит. Направление по тому, какая > 0.

const RUBS = (n) => Math.round(n * 100) / 100;
const DATE_RE = /^\d{2}\.\d{2}\.\d{4}/;
const AMOUNT_RE = /\d{1,3}(?:[ \u00A0]?\d{3})*[.,]\d{2}/g;

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const ownAccount = detectOwnAccount(textPages[0] || "");
  const header = { bank: "Банк ВТБ (ПАО)", account: ownAccount };

  const ops = [];
  const blocks = splitBlocks(lines);
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }
  return { ops, header, ownAccount };
}

function detectOwnAccount(firstPage) {
  const m = /Счет\s+(\d{20})/i.exec(firstPage || "");
  return m ? m[1] : null;
}

function flatten(textPages) {
  const out = [];
  for (const page of textPages) {
    for (let raw of String(page || "").split("\n")) {
      const line = raw.replace(/\r/g, "").trim();
      if (!line) continue;
      if (/^\d{1,3}\s*\/\s*\d{1,3}$/.test(line)) continue; // футер "12 / 345"
      if (/^\s*Стр\.?\s*\d+/i.test(line)) continue;
      out.push(line.replace(/[ \u00A0]+/g, " "));
    }
  }
  return out;
}

function splitBlocks(lines) {
  // Каждый блок начинается со строки-даты. Последующие строки — реквизиты блока.
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (DATE_RE.test(line) && /^\d{2}\.\d{2}\.\d{4}\s+\d/.test(line)) {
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
  const text = block.first + "\n" + block.rest.join("\n");
  // строка проводки начинается с даты
  const dm = /^(\d{2}\.\d{2}\.\d{4})\s+(\d+)\s+(\d{2})\s+(\d{10,12})\s+(\d{9})\s+(\d{20})/.exec(block.first);
  if (!dm) {
    // возможно нет ИНН/БИК на той же строке — попробуем добрать числа из блока
    const dm2 = /^(\d{2}\.\d{2}\.\d{4})\s+(\d+)\s+(\d{2})/.exec(block.first);
    if (!dm2) return null;
    const nums = text.matchAll(/\b(\d{20})\b/g); // счёт
    return null;
  }
  const date = dm[1];
  const docNumber = dm[2];
  const vo = dm[3];
  const inn = dm[4];
  const bik = dm[5];
  const counterpartyAccount = dm[6];

  // Наименование и две суммы: после счёта, до пары сумм вида "1 480.00 0.00"
  const afterAccount = text.slice(text.indexOf(dm[6]) + dm[6].length);
  // найти пару сумм: последовательность двух чисел с точкой через пробел
  const sumMatch = /(\d[\d\s]*\.\d{2})\s+(\d[\d\s]*\.\d{2})/.exec(afterAccount);
  let debit = 0, credit = 0;
  let name = null, purpose = null;
  if (sumMatch) {
    const d1 = parseSumText(sumMatch[1]);
    const d2 = parseSumText(sumMatch[2]);
    debit = d1; credit = d2;
    name = afterAccount.slice(0, sumMatch.index).trim();
    purpose = afterAccount.slice(sumMatch.index + sumMatch[0].length).trim();
  } else {
    // возможно только одна сумма (редкий случай) — пропускаем
    return null;
  }

  if (!name || (!debit && !credit)) return null;

  const direction = debit > 0 ? "debit" : "credit";
  const amount = direction === "debit" ? debit : credit;

  return {
    date,
    direction,
    amount,
    counterparty: clean(name) || null,
    counterpartyInn: inn || null,
    counterpartyAccount,
    ownAccount,
    bik,
    counterpartyBank: null,
    docNumber,
    vo,
    purpose: clean(purpose) || null,
  };
}

function parseSumText(s) {
  return RUBS(parseFloat(s.replace(/[ \u00A0]/g, "")));
}

function clean(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

module.exports = { parse, formatId: "vtb" };