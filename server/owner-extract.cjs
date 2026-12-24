"use strict";

// Извлечение владельца счёта (имя + ИНН) из выписки.
//
// Правило для банков, кроме СберБизнес (там ИНН владельца берёт сам парсер):
//  1) ИНН владельца ищем в ШАПКЕ выписки — по маркерам «Клиент», «Владелец счета»,
//     «ИНН» рядом с названием организации/ИП. Примеры форматов:
//       - Точка:        «Клиент Индивидуальный предприниматель …» + строка «ИНН 682902598090»
//       - Райффайзен:   «Клиент / Client: <имя> ИНН / INN, КИО/KIO: 463000445981»
//       - Нац.стандарт: «ООО "Деметра", ИНН 3661071655»
//  2) Если в шапке ИНН НЕ выведен (например, ВТБ: «Владелец счета: …» без номера),
//     ищем ИНН в ТЕЛЕ таблицы:
//       - переводы между своими счетами (счёт контрагента == ownAccount);
//       - проводки, где упоминается имя/название владельца рядом с ИНН.

// ИНН: ровно 12 или 10 цифр, не обрезая и не захватывая продолжение числа.
const INN_10_12 = String.raw`(?:\d{12}|\d{10})(?![0-9])`;

function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clean(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

const TITLES = /^(?:ИП|ООО|АО|ЗАО|НКО|КФХ|ОО|ПО|ГК|Общество|Индивидуальный|предприниматель)$/i;

// Извлекает имя владельца из шапки выписки (первые ~30 строк).
function ownerNameFromLines(lines) {
  const head = lines.slice(0, 30).join("\n");
  const H = "\n" + head;

  // ВТБ: «Владелец счета: Индивидуальный предприниматель ОВСЯННИКОВ …»
  let m = /Владелец\s+счета\s*:?\s*([^\n]+)/i.exec(H);
  if (m) return clean(m[1].replace(/Входящий остаток.*$/i, ""));

  // Райффайзен: «Клиент / Client: <имя> ИНН / INN, КИО/KIO: …»
  m = /Клиент\s*\/\s*Client\s*:\s*([^\n]*?)\s+ИНН/i.exec(H);
  if (m) return clean(m[1]);

  // Точка / общий случай: «Клиент Индивидуальный предприниматель …»
  m = /^[\s\n]*Клиент\s+(Индивидуальный|ИП|Общество|ООО|АО|ЗАО|НКО|КФХ|ИНН|Самозанят|ЮЛ|ИП)[^\n]*/im.exec(H);
  // m[0] может начинаться с переводов строки/пробелов — снимаем их вместе с «Клиент».
  if (m) return clean(m[0].replace(/^\s*Клиент\s+/i, "").replace(/ИНН.*$/i, ""));

  // Нац.стандарт / Альфа и пр.: «ООО "Деметра", ИНН 3661071655»
  m = /\n([А-ЯЁA-Z«"“][^,\n]*?),\s*ИНН\s*(?:\d{10}|\d{12})/i.exec(H);
  if (m) return clean(m[1]);

  return null;
}

// Регулярное выражение по первым двум значимым словам имени владельца
// (без титулов ИП/ООО/Индивидуальный предприниматель).
function miniNameRe(name) {
  const words = String(name || "")
    .split(/[\s,]+/)
    .map((w) => w.replace(/[^ЁёА-Яа-яA-Za-z0-9-]/g, ""))
    .filter((w) => w.length > 1 && !TITLES.test(w))
    .slice(0, 2);
  if (!words.length) return null;
  return new RegExp(words.map(escRe).join("\\s+"), "i");
}

// «КИО/KIO: 123…» — не ИНН: вырезаем такие фрагменты из строки перед поиском ИНН,
// иначе шаблон после метки ИНН перескакивает через «, КИО/KIO:» к чужому номеру.
function stripKio(line) {
  let s = String(line || "");
  for (let i = 0; i < 3; i++) {
    const n = s.replace(/\s*,?\s*КИО(?:\s*\/\s*KIO)?\s*:?\s*\d{10,12}/gi, "");
    if (n === s) break;
    s = n;
  }
  return s;
}

// Извлекает ИНН владельца из шапки (только контекст владельца).
function ownerInnFromHeader(lines, name) {
  const limit = Math.min(lines.length, 30);
  const nameRe = name ? miniNameRe(name) : null;

  // Находим строки, "принадлежащие владельцу": с маркером, именем, или ИНН-строка
  // сразу после строки владельца.
  const ownerIdx = [];
  for (let i = 0; i < limit; i++) {
    const l = lines[i] || "";
    if (/^\d{2}\.\d{2}\.\d{4}/.test(l)) continue; // строки-проводки (тело) пропускаем

    const hasMarker = /Клиент\s*:?\s*\/?\s*Client|Владелец\s+счета|^Клиент/.test(l);
    const hasName = nameRe ? nameRe.test(l) : false;
    if (hasMarker || hasName) {
      ownerIdx.push(i);
      continue;
    }
    // ИНН-строка сразу после строки владельца («ИНН 682902598090» / «682902598090»)
    const isInnLine = /^ИНН\s*[^0-9]{0,10}\d{10,12}$/i.test(l) || /^\d{10,12}$/.test(l);
    if (isInnLine && ownerIdx.includes(i - 1)) ownerIdx.push(i);
  }

  for (const i of ownerIdx.sort((a, b) => a - b)) {
    const l = stripKio(lines[i] || "");
    // ИНН прямо в строке владельца
    const m = new RegExp(`(?:ИНН\\s*[^\\d]{0,44}|\\/INN[^\\d]{0,44})(${INN_10_12})`, "i").exec(l);
    if (m) return m[1];
    // просто 10/12-значное в строке
    const bare = new RegExp(`^(${INN_10_12})$`).exec(l);
    if (bare) return bare[1];
    // «ИНН <число>» как отдельная строка
    const via = new RegExp(`^ИНН\\s*[^\\d]{0,10}(${INN_10_12})$`, "i").exec(l);
    if (via) return via[1];
  }
  return null;
}

// Ищет ИНН владельца в теле таблицы, когда в шапке его нет.
function ownerInnFromBody(fullText, ownAccount, name) {
  if (!fullText) return null;
  const lines = String(fullText).split(/\r?\n/);

  // 1) Переводы между своими счетами: на строке есть ownAccount → ИНН тут же.
  if (ownAccount && ownAccount.length >= 20) {
    for (const l of lines) {
      if (l.includes(ownAccount)) {
        const m = new RegExp(`\\b(${INN_10_12})\\b`).exec(stripKio(l).replace(ownAccount, ""));
        if (m) return m[1];
      }
    }
  }

  // 2) Имя/название владельца в проводке рядом с ИНН (на той же строке или соседних).
  const nameRe = name ? miniNameRe(name) : null;
  if (nameRe) {
    for (let i = 0; i < lines.length; i++) {
      const near = [lines[i] || "", lines[i - 1] || "", lines[i + 1] || ""];
      if (!near.some((x) => nameRe.test(x))) continue;
      for (const x of near) {
        const m = new RegExp(`\\b(${INN_10_12})\\b`).exec(stripKio(x));
        if (m) return m[1];
      }
    }
  }
  return null;
}

// Полное извлечение владельца.
// firstPage — текст первой страницы (шапка), fullText — весь текст выписки,
// ownAccount — расчётный счёт клиента.
function extractOwner(firstPage, fullText, ownAccount) {
  const lines = String(firstPage || "")
    .split(/\r?\n/)
    .map((s) => s.trim());
  const name = ownerNameFromLines(lines);
  let inn = ownerInnFromHeader(lines, name);
  if (!inn) inn = ownerInnFromBody(fullText, ownAccount, name);
  return { name, inn };
}

module.exports = { extractOwner, ownerNameFromLines, ownerInnFromHeader, ownerInnFromBody, miniNameRe };