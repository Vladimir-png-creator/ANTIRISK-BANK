"use strict";

// Парсер выписки АО Банк «Национальный стандарт» (PDF).
// Блочный формат. Каждая операция начинается строкой типа "П.П. № 8" / "Б.О. № 1969",
// далее "от ДАТА [ДАТА]" и реквизиты контрагента (ИНН, КПП, счёт, банк, БИК),
// затем сумма (формат "304 500-00" — дефис вместо запятой) и назначение платежа.
// Направление определяется по содержанию назначения (поступление/списание).

const RUBS = (n) => Math.round(n * 100) / 100;
const DOC_START = /^(Б\.О\.|П\.П\.|ПЛ\.ПОР\.|Инкасс|Платежное)\s*№\s*\S+\s*$/i;
const CREDIT_MARKERS = [/зачислени/i, /поступил/i, /возврат/i, /выручк/i, /принято/i, /пополнен/i];
const DEBIT_MARKERS = [/оплат/i, /комисси/i, /взнос/i, /налог/i, /ндс/i, /перечисл/i, /страхов/i, /платеж/i, /удержан/i, /погаш/i, /аренд/i];

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const ownAccount = detectOwnAccount(textPages[0] || "");
  const header = { bank: "АО Банк «Национальный стандарт»", account: ownAccount };

  const ops = [];
  const blocks = splitBlocks(lines);
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }
  return { ops, header, ownAccount };
}

function detectOwnAccount(firstPage) {
  const m = /Выписка по счёту\s+(\d{20})/i.exec(firstPage || "");
  return m ? m[1] : null;
}

function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (DOC_START.test(line)) {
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
  const docMatch = /(Б\.О\.|П\.П\.|ПЛ\.ПОР\.)\s*№\s*(\S+)/i.exec(block.first);
  if (!docMatch) return null;
  const docType = docMatch[1];
  const docNumber = docMatch[2];

  const joined = block.rest.join("\n");
  // даты: "от ДД.ММ.ГГГГ ДД.ММ.ГГГГ" — берём вторую (операции), fallback первую
  let date = null;
  const dm = joined.match(/от\s+(\d{2}\.\d{2}\.\d{4})(?:\s+(\d{2}\.\d{2}\.\d{4}))?/i);
  if (dm) date = dm[2] || dm[1];

  const innM = /ИНН\s+(\d{10,12})/i.exec(joined);
  const inn = innM ? innM[1] : null;
  const accM = /счёт\s*№\s*(\d{20})/i.exec(joined);
  const acc = accM ? accM[1] : null;
  const bikM = /БИК\s+(\d{9})\b/i.exec(joined);
  const bik = bikM ? bikM[1] : null;
  const bankM = /[.,]\s*([А-ЯЁ][А-ЯЁ \u00A0"«»]{3,}?)\s*,\s*БИК/i.exec(joined);
  const bank = bankM ? clean(bankM[1]) : null;

  // сумма: число вида "304 500-00" / "700-00" / "158-50" / "24 174-15"
  const amtM = /(\d{1,3}(?:[ \u00A0]?\d{3})*-\d{2}(?!\d))/.exec(joined);
  const amount = amtM ? RUBS(parseFloat(amtM[1].replace(/[ \u00A0]/g, "").replace("-", "."))) : null;
  if (amount == null) return null;

  // назначение: текст после суммы
  const purpose = clean(joined.slice(amtM.index + amtM[0].length));

  const direction = isCredit(purpose) ? "credit" : "debit";

  return {
    date,
    direction,
    amount,
    counterparty: extractName(block.rest),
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

function extractName(restLines) {
  // имя — строки после "от ДД.ММ.ГГГГ", до счёта/суммы
  const parts = [];
  let started = false;
  for (const l of restLines) {
    const t = l.trim();
    if (/^от\s+\d{2}\.\d{2}\.\d{4}/i.test(t)) { started = true; continue; }
    if (!started) continue;
    if (/ИНН|КПП|счёт|БИК|Оплата|Комисс|Зачисл|Перечисл|Возврат|Страхов/iu.test(t)) break;
    if (t) parts.push(t);
  }
  const name = parts.join(" ");
  const cleanName = name.replace(/и т\.д\./g, "").trim();
  return cleanName.replace(/["«»]/g, "").trim() || null;
}

function isCredit(p) {
  if (!p) return false;
  if (CREDIT_MARKERS.some((re) => re.test(p))) return true;
  return false;
}

function flatten(textPages) {
  const out = [];
  for (const p of textPages) {
    for (let raw of String(p || "").split("\n")) {
      const line = raw.replace(/\r/g, "").trim();
      if (!line) continue;
      if (/^\d{1,4}\s*\/\s*\d{1,4}$/.test(line)) continue;
      out.push(line.replace(/[ \u00A0]+/g, " "));
    }
  }
  return out;
}
function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }

module.exports = { parse, formatId: "nstan" };