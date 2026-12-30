/* Автосборка: tools/build-bundle.cjs — не редактировать вручную. */
(function (global) {
"use strict";
var defs = {}, cache = {};
function normalize(fromId, p) {
  var base = fromId ? fromId.split('/') : [];
  if (base.length) base.pop();
  var parts = p.split('/');
  for (var i = 0; i < parts.length; i++) {
    var s = parts[i];
    if (!s || s === '.') continue;
    if (s === '..') base.pop(); else base.push(s);
  }
  return base.join('/');
}
function req(fromId, p) {
  var id = normalize(fromId, p);
  var m = cache[id];
  if (m) return m.exports;
  var fn = defs[id];
  if (!fn) throw new Error('Модуль не найден: ' + id);
  m = { exports: {} };
  cache[id] = m;
  fn(m, m.exports, function (x) { return req(id, x); });
  return m.exports;
}
function load(id) { return req('', id); }
defs["bank-detection.cjs"] = function (module, exports, require) {
"use strict";

// Детекция банка и формата выписки по заголовочному тексту.
// Каждый банк-парсер регистрирует набор сигнатур (маркеров в шапке/тексте).
// Сейчас поддерживается:
//   - "sber-business": СберБизнес (ПАО СБЕРБАНК, "ВЫПИСКА ОПЕРАЦИЙ ПО ЛИЦЕВОМУ СЧЕТУ")
// Формат TXT регистрируется как задел (parse задел в parsers/index.cjs).

const FORMATS = {
  "sber-business": {
    id: "sber-business",
    name: "СберБизнес",
    bank: "ПАО СБЕРБАНК",
    kind: "pdf",
    signals: [
      /ВЫПИСКА ОПЕРАЦИЙ ПО ЛИЦЕВОМУ СЧЕТУ/i,
      /СберБизнес\.\s*\d/i,
    ],
    description: "Выписка СберБизнес (PDF). Проводки: дата, счёт, дебет/кредит, № документа, ВО, банк (БИК), назначение.",
  },
  "vtb": {
    id: "vtb",
    name: "ВТБ",
    bank: "Банк ВТБ (ПАО)",
    kind: "pdf",
    signals: [
      /ВЫПИСКА за период/i,
      /БАНКА ВТБ \(ПАО\)/i,
    ],
    description: "Выписка ВТБ (PDF). Сводная таблица: Дата, №, ВО, ИНН, БИК, Счёт, наименование, Дебет/Кредит, назначение.",
  },
  "tbank": {
    id: "tbank",
    name: "Т-Банк",
    bank: "АО «ТБанк»",
    kind: "pdf",
    signals: [
      /Акционерное общество «ТБанк»/i,
      /Акционерное общество "ТБанк"/i,
      /tbank\.ru/i,
      /Выписка по счету №/i,
    ],
    description: "Выписка Т-Банка (PDF). Проводки блочные: Дата, Вид, Номер, Корреспондент, Содержание, сумма.",
  },
  "ozon": {
    id: "ozon",
    name: "Озон Банк",
    bank: "ООО «ОЗОН БАНК»",
    kind: "pdf",
    signals: [
      /ООО "ОЗОН БАНК"/i,
      /ООО "Озон Банк"/i,
      /ООО «ОЗОН БАНК»/i,
    ],
    description: "Выписка Озон Банка (PDF). Таблица: Дата, Номер, Дебет/Кредит, контрагент, назначение.",
  },
  "tochka": {
    id: "tochka",
    name: "Банк Точка",
    bank: "ООО «Банк Точка»",
    kind: "pdf",
    signals: [
      /ООО «Банк Точка»/i,
      /ООО "Банк Точка"/i,
      /Банк Точка/i,
    ],
    description: "Выписка Банка Точка (PDF). Проводки блочные: Номер, контрагент, Дебет/Кредит, назначение.",
  },
  "uralsib": {
    id: "uralsib",
    name: "Уралсиб",
    bank: "ПАО «БАНК УРАЛСИБ»",
    kind: "pdf",
    signals: [
      /БАНК УРАЛСИБ/i,
      /ИНН\s*\/?\s*КИО\s*:/i,
    ],
    description: "Выписка ПАО «БАНК УРАЛСИБ» (PDF). Проводки: №, даты, наименование корреспондента и счёт/ИНН/БИК/сумма, многострочное назначение. Направление калибруется по «Обороты».",
  },
  "raiffeisen": {
    id: "raiffeisen",
    name: "Райффайзенбанк",
    bank: "АО «Райффайзенбанк»",
    kind: "pdf",
    signals: [
      /Выписка по счету клиента/i,
      /Account statement/i,
    ],
    description: "Выписка Райффайзенбанка (PDF). Двуязычный табличный формат со счёт-данными и назначением.",
  },
  "alfa": {
    id: "alfa",
    name: "Альфа-Банк",
    bank: "АО «АЛЬФА-БАНК»",
    kind: "pdf",
    signals: [
      /АО «АЛЬФА-БАНК»/i,
      /АО "АЛЬФА-БАНК"/i,
      /АЛЬФА-БАНК/i,
    ],
    description: "Выписка Альфа-Банка (PDF). Проводки блочные: Дата, Номер, Дебет/Кредит, контрагент, банк, назначение.",
  },
  "nstan": {
    id: "nstan",
    name: "Национальный стандарт",
    bank: "АО Банк «Национальный стандарт»",
    kind: "pdf",
    signals: [
      /АО Банк "Национальный стандарт"/i,
      /НАЦИОНАЛЬНЫЙ\s*\n?\s*СТАНДАРТ/i,
      /Банк "Национальный стандарт"/i,
    ],
    description: "Выписка АО Банк «Национальный стандарт» (PDF). Проводки блочные: документ, дата, корреспондент, оборот, назначение.",
  },
  "unicredit": {
    id: "unicredit",
    name: "ЮниКредит Банк",
    bank: "АО «ЮниКредит Банк»",
    kind: "pdf",
    signals: [
      /ВЫПИСКА ИЗ ЛИЦЕВОГО СЧЕТА\s*\/\s*STATEMENT OF ACCOUNT/i,
      /ЮниКредит Банк/i,
      /UniCredit Bank/i,
      /Номер счета\s*\/\s*Account No/i,
    ],
    description: "Выписка АО «ЮниКредит Банк» (PDF). Формат STATEMENT OF ACCOUNT: №, дата, № документа, референс, корр. счёт и ИНН, счёт, БИК, контрагент, сумма, назначение; направление — по итогам страницы «Итого обороты по дебету/кредиту».",
  },
  "ce-1c": {
    id: "ce-1c",
    name: "1CClientBankExchange",
    bank: "банк-клиент",
    kind: "txt",
    signals: [
      /1CClientBankExchange/i,
    ],
    description: "Текстовая выписка формата 1CClientBankExchange (Альфа-Бизнес, ВТБ, Сбербанк Бизнес Онлайн и др.). Секции документов с реквизитами.",
  },
  "text-1c": {
    id: "text-1c",
    name: "TXT / 1С",
    bank: "различные",
    kind: "txt",
    signals: [
      /СБЕРБАНК/i,
      /ТИНЬКОФФ/i,
      /ВТБ/i,
      /АЛЬФА/i,
      /РАЙФФАЙЗЕН/i,
    ],
    description: "Текстовая выписка (1С или свободный текст). Задел: парсер добавляется позже.",
  },
};

function detect(text, fileName) {
  // Кавычки-ёлочки/лапки приводим к обычным: сигнатуры с "..." тогда срабатывают
  // и для «...», и для "...".
  const lower = String(text || "").slice(0, 4000).replace(/[«»“”„]/g, '"');
  const ext = (fileName || "").toLowerCase();
  // Расширение известно (pdf/txt/csv) — ограничиваем вид формата; если
  // расширения нет (файл «vypiska»), ищем среди всех форматов по содержимому.
  const knownExt = /\.(pdf|txt|csv)$/.test(ext);
  const isPdf = ext.endsWith(".pdf");
  const isTxt = ext.endsWith(".txt") || ext.endsWith(".csv") || !isPdf;

  // Выбираем формат по числу совпавших сигналов (а не по порядку в списке);
  // при равенстве — по доле совпавших (confidence).
  let best = null;
  for (const key of Object.keys(FORMATS)) {
    const f = FORMATS[key];
    if (knownExt) {
      if (f.kind === "pdf" && !isPdf) continue;
      if (f.kind === "txt" && !isTxt) continue;
    }
    const matched = f.signals.filter((re) => re.test(lower)).length;
    if (matched === 0) continue;
    const confidence = matched / f.signals.length;
    if (!best || matched > best.matched || (matched === best.matched && confidence > best.confidence)) {
      best = { format: f.id, formatName: f.name, bank: f.bank, kind: f.kind, confidence, matched };
    }
  }
  if (best) {
    return { format: best.format, formatName: best.formatName, bank: best.bank, kind: best.kind, confidence: best.confidence };
  }
  return { format: null, formatName: null, bank: null, kind: isPdf ? "pdf" : "txt", confidence: 0 };
}

function listFormats() {
  return Object.values(FORMATS).map((f) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    description: f.description,
  }));
}

module.exports = { detect, listFormats };
};
defs["owner-extract.cjs"] = function (module, exports, require) {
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
};
defs["text-encoding.cjs"] = function (module, exports, require) {
"use strict";

// Детекция кодировки текстовых файлов выписок.
// Формат 1CClientBankExchange и прочие текстовые выгрузки часто сохраняются
// в windows-1251 без BOM. Определяем кодировку по валидности UTF-8:
//   - если байты образуют валидную UTF-8 и результат содержит кириллицу/искомые
//     маркеры вида "=..." — это UTF-8;
//   - в противном случае пробуем windows-1251.

function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);

  // Пробуем UTF-8: валидна ли последовательность байтов.
  if (isValidUtf8(bytes)) {
    const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
    if (looksRussian(utf8) || has1CHeader(utf8)) {
      return { text: utf8, encoding: "utf-8" };
    }
  }

  // Иначе windows-1251 (или cp866/другая однобайтовая — пытаемся 1251 и её же кодируем).
  const win = new TextDecoder("windows-1251").decode(buffer);
  return { text: win, encoding: "windows-1251" };
}

function isValidUtf8(bytes) {
  // Примитивная, но надёжная проверка: декодировать без error и снова закодировать —
  // если получились те же байты (для совместимых), это означает корректную UTF-8.
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch (_) {
    return false;
  }
}

function looksRussian(text) {
  return /[А-ЯЁа-яё]/.test(text);
}

function has1CHeader(text) {
  return /1CClientBankExchange|СекцияРасчСчет/i.test(text);
}

module.exports = { decodeText, detectEncoding: decodeText };
};
defs["period-extract.cjs"] = function (module, exports, require) {
"use strict";

// Период выписки из её текста (шапка), когда парсер его не заполнил и в имени
// файла диапазона нет: «за период с 01.01.2026 по 30.06.2026»,
// «за 01.12.2025 - 30.11.2026», «01.12.2025 – 30.11.2026», «2025.12.01-2026.11.30».
// Возвращает «ДД.ММ.ГГГГ – ДД.ММ.ГГГГ» или null.
function extractPeriodFromText(text) {
  const s = String(text || "").slice(0, 8000);
  let m = /(?:за\s+период|период|за)\s*:?\s*с?\s*(\d{2}\.\d{2}\.\d{4})\s*(?:по|[-–—])\s*(\d{2}\.\d{2}\.\d{4})/i.exec(s);
  if (m) return `${m[1]} – ${m[2]}`;
  m = /с\s+(\d{2}\.\d{2}\.\d{4})\s+по\s+(\d{2}\.\d{2}\.\d{4})/i.exec(s);
  if (m) return `${m[1]} – ${m[2]}`;
  m = /\b(\d{2}\.\d{2}\.\d{4})\s*[-–—]\s*(\d{2}\.\d{2}\.\d{4})\b/.exec(s);
  if (m) return `${m[1]} – ${m[2]}`;
  m = /(\d{4})\.(\d{2})\.(\d{2})\s*[-–—]\s*(\d{4})\.(\d{2})\.(\d{2})/.exec(s);
  if (m) return `${m[3]}.${m[2]}.${m[1]} – ${m[6]}.${m[5]}.${m[4]}`;
  return null;
}

module.exports = { extractPeriodFromText };

};
defs["parsers/index.cjs"] = function (module, exports, require) {
"use strict";

// Реестр парсеров. Формат определяется bank-detection, затем вызывается нужный парсер.
// Сейчас доступен только sber-business (PDF). Для text-1c поставлен задел.

const sber = require("./sber-business.cjs");
const ce1c = require("./ce-1c.cjs");
const vtb = require("./vtb.cjs");
const ozon = require("./ozon.cjs");
const tochka = require("./tochka.cjs");
const raiffeisen = require("./raiffeisen.cjs");
const tbank = require("./tbank.cjs");
const alfa = require("./alfa.cjs");
const nstan = require("./nstan.cjs");
const uralsib = require("./uralsib.cjs");
const unicredit = require("./unicredit.cjs");

const REGISTRY = {
  "sber-business": sber,
  "unicredit": unicredit,
  "ce-1c": ce1c,
  "vtb": vtb,
  "ozon": ozon,
  "tochka": tochka,
  "raiffeisen": raiffeisen,
  "tbank": tbank,
  "alfa": alfa,
  "nstan": nstan,
  "uralsib": uralsib,
};

// Задел под TXT-парсер: пока возвращает понятную ошибку, чтобы каркас был целостным.
function parseTxtPlaceholder(text) {
  return {
    error: "Парсер текстовых выписок (TXT/1С) ещё не реализован для этого формата.",
    ops: [],
    header: {},
  };
}

function getParser(formatId) {
  return REGISTRY[formatId] || null;
}

module.exports = { getParser, parseTxtPlaceholder, registry: REGISTRY };
};
defs["parsers/alfa.cjs"] = function (module, exports, require) {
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
};
defs["parsers/ce-1c.cjs"] = function (module, exports, require) {
"use strict";

// Парсер выписок в формате 1CClientBankExchange (текстовые выгрузки банк-клиентов:
// Альфа-Бизнес, ВТБ, Сбербанк Бизнес Онлайн, др.).
// Кодировка текста уже нормализована до UTF-8 (см. text-encoding.cjs).
//
// Формат: строки "Ключ=Значение". Блоки операций ограничены маркерами
//   СекцияДокумент=...  и  КонецДокумента
// Направление определяем по собственному счёту:
//   ПлательщикСчет == ownAccount  -> списание (debit)
//   ПолучательСчет == ownAccount  -> поступление (credit)

const RUBS = (n) => Math.round(n * 100) / 100;

function parse(textPages, meta) {
  // textPages: массив. Для TXT это один элемент с полным текстом.
  const raw = Array.isArray(textPages) ? textPages.join("\n") : String(textPages || "");

  const ownAccount = detectOwnAccount(raw);

  const ops = [];
  // Разбиваем на блоки документов.
  const blocks = splitDocumentBlocks(raw);

  for (const block of blocks) {
    const rec = parseKeyValues(block.lines || block);
    const op = buildOp(rec, ownAccount);
    if (op) ops.push(op);
  }

  const header = buildHeader(raw, meta, ownAccount);

  return { ops, header, ownAccount };
}

function detectOwnAccount(text) {
  // РасчСчет в шапке (до первой СекцияРасчСчет) или в секции расч.счёта.
  const m = /(?:^|\n)РасчСчет=(\d{20})/.exec(text);
  return m ? m[1] : null;
}

function buildHeader(raw, meta, ownAccount) {
  const get = (re) => {
    const m = re.exec(raw);
    return m ? m[1] : null;
  };
  const bank =
    get(/Отправитель=(.*)/) ||
    get(/Банк1=(.*)/) ||
    null;
  // Владелец счёта в 1CClientBankExchange: в проводках счёт владельца фигурирует как
  // ПлательщикСчет (исходящие) или ПолучательСчет (входящие). Берём имя/ИНН из
  // первой такой записи: поля Плательщик* / Получатель*.
  const owner = extractOwnerFromRecords(raw, ownAccount);
  return {
    bank: bank ? bank.replace(/\s+/g, " ").trim() : null,
    account: ownAccount,
    fromDate: get(/ДатаНачала=(\d{2}\.\d{2}\.\d{4})/),
    toDate: get(/ДатаКонца=(\d{2}\.\d{2}\.\d{4})/),
    opener: bank,
    clientName: owner.name,
    clientInn: owner.inn,
  };
}

// Имя + ИНН владельца счёта из 1CClientBankExchange. Владелец — сторона,
// чей счёт (ПлательщикСчет/ПолучательСчет) равен собственному счёту.
function extractOwnerFromRecords(raw, ownAccount) {
  if (!raw || !ownAccount) return { name: null, inn: null };
  const lines = String(raw).split(/\r?\n/);
  // Ищем первую запись, где сторона оплаты == ownAccount. Собираем по всему файлу
  // имя и ИНН из полей этой стороны (Плательщик1/ПлательщикИНН или Получатель1/ПолучательИНН).
  for (let i = 0; i < lines.length; i++) {
    const isPayer = lines[i].startsWith(`ПлательщикСчет=${ownAccount}`);
    const isReceipt = lines[i].startsWith(`ПолучательСчет=${ownAccount}`);
    if (!isPayer && !isReceipt) continue;
    let name = null, inn = null;
    // Имя: поле «Плательщик1»/«Получатель1» (без ИНН), иначе «Плательщик»/«Получатель».
    const nameKey = isPayer ? "Плательщик1" : "Получатель1";
    const fallbackKey = isPayer ? "Плательщик" : "Получатель";
    const innKey = isPayer ? "ПлательщикИНН" : "ПолучательИНН";
    for (let j = Math.max(0, i - 4); j <= Math.min(lines.length - 1, i + 6); j++) {
      if (lines[j].startsWith(`${innKey}=`)) inn = inn || lines[j].slice(innKey.length + 1).trim() || null;
      if (lines[j].startsWith(`${nameKey}=`)) name = name || lines[j].slice(nameKey.length + 1).trim() || null;
      if (lines[j].startsWith(`${fallbackKey}=`) && !name) {
        name = lines[j].slice(fallbackKey.length + 1).trim() || null;
      }
    }
    if (name) name = cleanupOwnerName(name);
    if (name || inn) return { name, inn };
  }
  return { name: null, inn: null };
}

function cleanupOwnerName(s) {
  // «ИНН, Название» → «Название»
  const m = /^\s*\d{10,12}\s*,\s*(.+)$/.exec(s);
  const core = m ? m[1] : s;
  return core.replace(/^["'«»\s]+/, "").replace(/["'«»\s]+$/, "").replace(/\s+/g, " ").trim() || null;
}

function splitDocumentBlocks(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (/^\s*СекцияДокумент=/.test(line)) {
      if (cur) blocks.push(cur);
      cur = { type: (line.split("=")[1] || "").trim(), lines: [line] };
      continue;
    }
    if (/^\s*КонецДокумента\s*$/.test(line) && cur) {
      cur.lines.push(line);
      blocks.push(cur);
      cur = null;
      continue;
    }
    if (cur) cur.lines.push(line);
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function parseKeyValues(linesArr) {
  const rec = {};
  for (const line of linesArr) {
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1);
    // удалить BOM/мусор с начала значения при необходимости
    val = val.replace(/^\uFEFF/, "");
    rec[key] = val.trim();
  }
  return rec;
}

function buildOp(rec, ownAccount) {
  const amount = parseAmount(rec["Сумма"]);
  if (amount == null) return null;

  const date = rec["Дата"] || rec["ДатаСписано"] || rec["ДатаПоступило"] || null;
  if (!date) return null;

  // Направление
  const payer = rec["ПлательщикСчет"] || "";
  const payee = rec["ПолучательСчет"] || "";

  let direction;
  if (ownAccount && payer === ownAccount) direction = "debit";
  else if (ownAccount && payee === ownAccount) direction = "credit";
  else {
    // fallback: если присутствует ДатаСписано (деньги ушли) -> debit
    direction = rec["ДатаСписано"] ? "debit" : "credit";
  }

  const docNumber = rec["Номер"] || null;
  const purpose = rec["НазначениеПлатежа"] || rec["КвитанцияСодержание"] || null;

  // контрагент
  let counterparty = null;
  let cInn = null;
  let cAccount = null;
  const cBank = [];
  if (direction === "debit") {
    counterparty = rec["Получатель"] || null;
    cInn = rec["ПолучательИНН"] || null;
    cAccount = payee || null;
    cBank.push(rec["ПолучательБанк1"], rec["ПолучательБанк2"]);
  } else {
    counterparty = rec["Плательщик"] || null;
    cInn = rec["ПлательщикИНН"] || null;
    cAccount = payer || null;
    cBank.push(rec["ПлательщикБанк1"], rec["ПлательщикБанк2"]);
  }
  // имя "ИНН, Название" -> оставить только название
  const cName = cleanupName(counterparty);
  const cBankName = cBank.filter(Boolean).join(" ") || null;

  let bik = null;
  if (direction === "debit" && rec["ПолучательБИК"]) bik = rec["ПолучательБИК"];
  if (direction === "credit" && rec["ПлательщикБИК"]) bik = rec["ПлательщикБИК"];

  return {
    date,
    direction,
    amount,
    counterparty: cName,
    counterpartyInn: cInn || null,
    counterpartyAccount: cAccount || null,
    ownAccount,
    bik,
    counterpartyBank: cBankName,
    docNumber,
    vo: null,
    purpose: purpose || null,
  };
}

function cleanupName(name) {
  if (!name) return null;
  // убрать ведущий ИНН: "ИНН, Название"
  const m = /^\s*\d{10,12}\s*,\s*(.+)$/.exec(name);
  const core = m ? m[1] : name;
  const cleaned = core.replace(/^["'«»\s]+/, "").replace(/["'«»\s]+$/, "");
  return cleaned || null;
}

function parseAmount(s) {
  if (s == null) return null;
  let n = s.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  return RUBS(parseFloat(n));
}

module.exports = { parse, formatId: "ce-1c" };
};
defs["parsers/nstan.cjs"] = function (module, exports, require) {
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
};
defs["parsers/ozon.cjs"] = function (module, exports, require) {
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
};
defs["parsers/raiffeisen.cjs"] = function (module, exports, require) {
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
};
defs["parsers/sber-business.cjs"] = function (module, exports, require) {
"use strict";

// Парсер выписки СберБизнес (PDF).
// Вход: текст страниц, извлечённый из PDF (server/pdf.cjs).
// Каждая проводка в извлечённом тексте начинается со строки-даты (DD.MM.YYYY),
// за которой идут реквизиты. Направление (поступление/списание) определяем так:
//   - собственный счёт (из шапки) идёт ПЕРВЫМ в блоке  => списание (сумма по дебету)
//   - счёт контрагента/корсчёт идёт ПЕРВЫМ             => поступление (сумма по кредиту)

const OWN_ACCOUNT_RE = /СЧЕТУ\s+(\d{20})/i;

function parse(textPages, meta) {
  const ownAccount = detectOwnAccount(textPages[0] || "");
  const lines = flattenLines(textPages);
  const header = buildHeader(textPages[0] || "", meta, ownAccount);

  const ops = [];
  const blocks = splitBlocks(lines);

  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  return { ops, header, ownAccount };
}

function detectOwnAccount(firstPageText) {
  const m = OWN_ACCOUNT_RE.exec(firstPageText);
  return m ? m[1] : null;
}

function flattenLines(textPages) {
  const out = [];
  for (const page of textPages) {
    for (let raw of page.split("\n")) {
      let line = raw.replace(/\r/g, "").trim();
      if (!line) continue;
      // убрать футер вида "34 / 263"
      if (/^\d{1,3}\s*\/\s*\d{1,3}$/.test(line)) continue;
      out.push(line);
    }
  }
  return out;
}

function buildHeader(first, meta, ownAccount) {
  const bank = first.match(/ПАО\s*СБЕРБАНК/i) ? "ПАО СБЕРБАНК" : null;
  const creator = meta.creator || null;
  const producer = meta.producer || null;
  const creation = meta.creationDate || null;
  const client = extractClient(first, ownAccount);
  return {
    bank,
    account: ownAccount,
    creator,
    producer,
    creation,
    clientName: client.name,
    clientInn: client.inn,
  };
}

// Извлекает название владельца счёта из шапки выписки и его ИНН из табличной части.
// Название — блок строк между строкой со счётом и строкой «за период/Российский рубль».
// ИНН — в теле таблицы после собственного счёта всегда идёт 12-значный ИНН владельца,
// затем его наименование (в шапке ИНН не выводится).
function extractClient(first, ownAccount) {
  const lines = String(first || "").split(/\r?\n/).map((s) => s.trim());
  const acctIdx = lines.findIndex((l) => ownAccount && l.includes(ownAccount) && /\d{20}/.test(l));

  // Название владельца — из шапки.
  let name = null;
  if (acctIdx >= 0) {
    const part = [];
    for (let i = acctIdx + 1; i < lines.length; i++) {
      const t = lines[i];
      if (!t) continue;
      if (/за период|Российский рубль|Дата предыдущей|Сумма по дебету|Дата проводки/i.test(t)) break;
      if (/^\d{12}$/.test(t)) break; // началась табличная часть
      if (ownAccount && t === ownAccount) continue;
      if (/^\d{20}$/.test(t)) continue;
      if (/^\d{6,9}$/.test(t)) continue;
      part.push(t);
    }
    const nm = part.join(" ").replace(/\s+/g, " ").trim();
    if (nm && !/^\d+$/.test(nm)) name = nm;
  }

  // ИНН владельца — первое 10- или 12-значное число сразу после собственного счёта в таблице.
  let inn = null;
  for (let i = 0; i < lines.length - 1; i++) {
    const t = lines[i];
    if (t === ownAccount || (ownAccount && t.endsWith(ownAccount))) {
      const nx = lines[i + 1];
      if (/^\d{10}$/.test(nx) || /^\d{12}$/.test(nx)) { inn = nx; break; }
    }
  }

  return { name, inn };
}

// Разбивает общий поток строк на блоки-проводки: новая проводка начинается
// со строки, которая является только датой DD.MM.YYYY.
function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (/^\d{2}\.\d{2}\.\d{4}$/.test(line)) {
      if (cur) blocks.push(cur);
      cur = { date: line, lines: [] };
      continue;
    }
    if (cur) cur.lines.push(line);
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function parseBlock(block, ownAccount) {
  const date = block.date;
  const txt = block.lines.join("\n");

  // счета (20 цифр) в порядке появления
  const accounts = [];
  for (const m of txt.matchAll(/\d{20}/g)) accounts.push(m[0]);

  // сумма (рубли с пробелом-разделителем, копейки через запятую)
  const amt = /(\d{1,3}(?: \d{3})*,\d{2})/.exec(txt);
  const amount = amt ? parseAmount(amt[1]) : null;

  // № документа и ВО идут сразу после суммы: "... 147 616,00 99024 01 БИК ..."
  let docNumber = null;
  let vo = null;
  if (amt) {
    const after = txt.slice(amt.index + amt[0].length);
    const tm = /^\s*(\d+)(?:\s+(\d+))?/.exec(after);
    if (tm) {
      docNumber = tm[1];
      vo = tm[2] || null;
    }
  }

  // ИНН контрагента. Собственный ИНН владельца счёта идёт первым в блоке,
  // затем (для исходящих) ИНН контрагента. Ищем ИНН после первой строки со счётом,
  // который не является собственным. Также фильтруем по близости к названию юрлица.
  // Сначала найдём владельца и его ИНН из шапки.
  let ownerInn = null;
  const ownerInnMatch = txt.match(/\b(\d{10}|\d{12})\b/);
  if (ownerInnMatch) ownerInn = ownerInnMatch[1]; // первое число — обычно ИНН владельца

  let inn = null;
  const allInns = [...txt.matchAll(/\b(\d{10}|\d{12})\b/g)].map((m) => m[1]);
  // ИНН контрагента — то, что не равно ИНН владельца и не равно счёту,
  // и желательно стоит рядом с названием ООО/АО/ИП.
  for (const cand of allInns) {
    if (cand === ownerInn) continue;
    if (cand === ownAccount) continue;
    if (/^(0{10}|0{12})$/.test(cand)) continue;
    inn = cand;
    break;
  }
  if (!inn && allInns.length) {
    inn = allInns[allInns.length - 1]; // fallback: последний ИНН
  }

  // БИК и банк контрагента
  const bikMatch = /БИК\s+(\d{9})/.exec(txt);
  const bik = bikMatch ? bikMatch[1] : null;

  // направление
  let direction = "debit"; // по умолчанию списание
  if (ownAccount && accounts.length >= 1) {
    if (accounts[0] !== ownAccount) {
      direction = "credit"; // первой встретился счёт контрагента => поступление
    }
  }

  // контрагент: название и ИНН
  const counterparty = extractCounterparty(txt, ownAccount, accounts[0] || null, direction, accounts, amt ? amt[1] : null);

  // назначение: текст после блока "БИК ..." или после счёта/суммы — грубо: весь остаток
  const paymentPurpose = extractPurpose(txt);

  if (amount == null) return null; // не смогли распарсить сумму — не считаем проводкой

  return {
    date,
    direction,
    amount,
    counterparty: counterparty.name,
    counterpartyInn: inn,
    counterpartyAccount: accounts.length > 1 ? accounts[1] : accounts[0],
    ownAccount,
    bik,
    counterpartyBank: counterparty.bank,
    docNumber,
    vo,
    purpose: paymentPurpose,
  };
}

function extractCounterparty(txt, ownAccount, firstAccount, direction, accounts, amountLineText) {
  // Позиционный разбор блока. Строки блока:
  //   debit: [owner lines...] cч-контрагента, ИНН, ИМЯ, строка-суммы
  //   credit: сч-контрагента, ИНН, ИМЯ/БАНК, [owner lines...], строка-суммы
  let name = null;
  let bank = null;
  const lines = txt.split("\n");
  const lineHasAmount = (l) => /\d{1,3}(?: \d{3})*,\d{2}/.test(l);

  // строка, содержащая сумму
  let amtIdx = lines.findIndex(lineHasAmount);

  // Банк контрагента: после "БИК <9 цифр>" до конца строки
  const bikMatch = txt.match(/БИК\s+\d{9}\s*(.*)/);
  if (bikMatch) {
    bank = bikMatch[1].trim();
    const cut = bank.search(/(?<![А-ЯЁа-яёA-Za-z])(Оплата|Взносы|Зачисление|Прием|Принят|Комиссия|Плата|Перечисление|Единый|Возврат|Погашен|в том числе|НДС|Счет|Договор|Вознаграждение)(?![А-ЯЁа-яёA-Za-z])/i);
    if (cut > 0) bank = bank.slice(0, cut).trim();
    if (!bank) bank = null;
  }

  const isOwnerLine = (l) => /ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ/i.test(l);
  const isNumberLine = (l) => /^\d[\d\s]*$/.test(l);

  if (direction === "debit") {
    // Имя — имя-строки непосредственно над строкой суммы (вверх до числа/владельца)
    if (amtIdx >= 0) {
      const collected = [];
      for (let i = amtIdx - 1; i >= 0; i--) {
        const l = lines[i].trim();
        if (!l || isNumberLine(l) || isOwnerLine(l) || /(?<![А-ЯЁа-яёA-Za-z])БИК(?![А-ЯЁа-яёA-Za-z])/i.test(l)) break;
        collected.unshift(l);
      }
      if (collected.length) name = collected.join(" ");
    }
  } else {
    // credit: имя/банк контрагента — между первым счётом и счётом владельца
    const acctIdx = findIndexes(lines, (l) => /\d{20}/.test(l));
    if (acctIdx.length >= 1) {
      const start = amtIdx >= 0 && acctIdx[0] < amtIdx ? amtIdx - 1 : acctIdx[0] + 1;
      // собираем строки после первого счёта до счёта владельца
      const collected = [];
      // кредит: после первого счёта идут ИНН и имя/банк контрагента.
      // Пропускаем короткие числовые строки (ИНН 10/12), собираем строки-имена,
      // стоп на счёте владельца (20 цифр), строке владельца или не-имённой строке.
      const knownNonName = /^\d{10}$|^\d{12}$|^Российский|^БИК|^Дата(?![А-ЯЁа-яёA-Za-z])|^Счет(?![А-ЯЁа-яёA-Za-z])/i;
      for (let i = acctIdx[0] + 1; i < lines.length; i++) {
        const l = lines[i].trim();
        if (!l) continue;
        if (/\d{20}/.test(l)) break; // счёт владельца
        if (isOwnerLine(l)) break;
        if (knownNonName.test(l)) continue; // ИНН и прочее
        if (/^(АО|ООО|ИП|ПАО|ЗАО|ОООО)/i.test(l) || /БАНК/i.test(l) || /[А-ЯЁ]{4}/.test(l)) {
          collected.push(l);
        } else {
          if (collected.length) break;
        }
      }
      if (collected.length) name = collected.join(" ");
    }
  }

  return { name: name || null, bank };
}

function findIndexes(arr, fn) {
  const out = [];
  for (let i = 0; i < arr.length; i++) if (fn(arr[i])) out.push(i);
  return out;
}

function extractPurpose(txt) {
  // Назначение платежа — текст блока после "БИК <код> <банк>".
  // В развёрнутых блоках банк многострочный, назначение начинается позже
  // со слова-маркера. Находим маркер в объединённом тексте и обрезаем от него.
  const bikPos = txt.indexOf("БИК");
  if (bikPos < 0) return stripPageFurniture(txt.split("\n").join(" ").trim());
  const after = txt.slice(bikPos).replace(/\s+/g, " ").trim(); // нормализуем пробелы/переносы
  // убрать "БИК <код>" в начале
  const noBik = stripPageFurniture(after.replace(/^БИК\s+\d{9}\s*/, ""));
  // найти маркер начала назначения
  const marker = noBik.search(/(?<![А-ЯЁа-яёA-Za-z])(Оплата|Предоплат[А-ЯЁа-яё]*|Доплат[А-ЯЁа-яё]*|Выплат[А-ЯЁа-яё]*|Зачислени[ея]|Взнос[А-ЯЁа-яё]*|При[её]м наличных|Принят[А-ЯЁа-яё]*|Комисси[яи]|Комиссион[А-ЯЁа-яё]*|Перечисление|Единый|Возврат[А-ЯЁа-яё]*|Погаш[А-ЯЁа-яё]*|Сч[её]т[А-ЯЁа-яё]*|Договор[А-ЯЁа-яё]*|Аренд[А-ЯЁа-яё]*|Заработн[А-ЯЁа-яё]*|Плата за|Выдач[А-ЯЁа-яё]*|Обеспечени[ея]|Исполнительн[А-ЯЁа-яё]*|Предоставлени[ея]|Списани[ея]|Удержан[А-ЯЁа-яё]*|По договору|По\s+ДС(?![А-ЯЁа-яёA-Za-z])|Покупк[А-ЯЁа-яё]*|На хозяйственные нужды|По решению)(?![А-ЯЁа-яёA-Za-z])/i);
  if (marker > 0) {
    return noBik.slice(marker).trim();
  }
  return noBik.trim();
}

// Убирает из назначения колонтитулы страниц: «15 / 38», «28.12.2026 СберБизнес. …»,
// шапку таблицы «Дата проводки Счет Сумма по дебету Сумма по кредиту … Дебет Кредит».
function stripPageFurniture(s) {
  const cuts = [
    /\s\d{2}\.\d{2}\.\d{4}\s+СберБизнес\./,
    /\sДата\s+проводки\b/i,
    /\sСчет\s+Сумма по дебету\s+Сумма по кредиту\b/i,
    /\sДебет\s+Кредит\b/i,
  ];
  let cut = s.length;
  for (const re of cuts) {
    const m = re.exec(s);
    if (m && m.index < cut) cut = m.index;
  }
  let out = s.slice(0, cut).trim();
  out = out.replace(/\s+\d{1,3}\s*\/\s*\d{1,3}$/, "").trim();
  return out;
}

function parseAmount(s) {
  const n = s.replace(/\s/g, "").replace(",", ".");
  return Math.round(parseFloat(n) * 100) / 100;
}

module.exports = { parse, formatId: "sber-business" };
};
defs["parsers/tbank.cjs"] = function (module, exports, require) {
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
};
defs["parsers/tochka.cjs"] = function (module, exports, require) {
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
};
defs["parsers/unicredit.cjs"] = function (module, exports, require) {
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

};
defs["parsers/uralsib.cjs"] = function (module, exports, require) {
"use strict";

// Парсер выписки ПАО «БАНК УРАЛСИБ» (PDF).
// Формат:
//   Шапка: «Выписка по счету клиента / за период с … по …»
//          «Номер счета: 408028…», «Банк: ПАО "БАНК УРАЛСИБ" …,», 
//          «Клиент: ИП … ИНН/КИО: 366230015560», «Наименование счета: …»
//   Столбцы: № док | Дата | Дата операции | Реквизиты корреспондента
//            (Наименование | Счет | ИНН | Банк) | Дебет/Кредит Сумма | Основание
//   Строка проводки (личинно, без координат колонок из-за PDFium):
//      <№> <ДД.ММ.ГГГГ> <ДД.ММ.ГГГГ> <наим. корреспондента> <счёт-20> <ИНН> <БИК> <сумма> [назначение]
//   Наименование, счёт/ИНН/БИК/сумма и назначение могут быть многострочными.
//   Сумма с пробелом-разделителем тысяч: «1 990,00».
//   Внизу: «Обороты: <дебет> <кредит>», «Входящий/Исходящий остаток …».
//
// Направление (Дебет/Кредит) извлекается по семантике назначения и затем
// калибруется под контрольные суммы «Обороты: …» (как в alfa.cjs).

const RUBS = (n) => Math.round(n * 100) / 100;

// Строка-заглушка проводки: №  ДАТА_ДОК  ДАТА_ОПЕР  [прочее…]
// Реквизиты корреспондента и назначение могут лежать на следующих строках,
// поэтому обязательного «хвоста» в первой строке нет.
const BLOCK_START = /^(\d{1,10})\s+(\d{2}\.\d{2}\.\d{4})\s+(\d{2}\.\d{2}\.\d{4})(?:\s+(.+))?$/;

// Признаки поступления (Кредит). В основном назначаемые по семантике,
// затем корректируются под контрольные обороты.
const CREDIT_MARKERS = [
  /перечисление личных/i,
  /зачислен/i,
  /поступлен/i,
  /возврат/i,
  /пополнен/i,
  /перевод\s+с\s+нашего\s+счета\s+на\s+счет(?![А-ЯЁа-яёA-Za-z])/i,
];

// Признаки СПИСАНИЯ (Дебет). Имеют приоритет над кредитными маркерами,
// т.к. в назначение могут входить подстроки кредитных фраз («Комиссия за перевод
// на счет физ.лица», «Оплата … »).
const DEBIT_MARKERS = [
  /комисси/i,
  /оплат/i,
  /списани/i,
  /удержан/i,
  /выдач/i,
  /взнос/i,
  /налог/i,
  /^енп\./i,
  /страхов/i,
  /погаш/i,
  /возмещ/i,
  /перечисл(?:ение|ены)\s+средств\s+за(?![А-ЯЁа-яёA-Za-z])/i,
];

// Направление для строки «Перевод со счёта *X на счёт *Y»:
// кредит, если второй счёт (назначение) — наш собственный; дебет, если первый.
function directionForTransfer(purpose, ownAccount) {
  const m = /перевод\s+со\s+счёта\s+\*(\d+)\s+на\s+счёт\s+\*(\d+)/i.exec(purpose || "");
  if (!m || !ownAccount) return null;
  const ownTail = ownAccount.slice(-4);
  if (m[2] === ownTail) return "credit";   // перевод НА наш счёт
  if (m[1] === ownTail) return "debit";    // перевод С нашего счёта
  return null;
}

function parse(textPages, meta) {
  const lines = flatten(textPages);
  const fullText = lines.join("\n");

  const header = buildHeader(textPages[0] || "");
  const ownAccount = header.account;

  const blocks = splitBlocks(lines);
  const ops = [];
  for (const block of blocks) {
    const op = parseBlock(block, ownAccount);
    if (op) ops.push(op);
  }

  const sums = parseTurnovers(fullText);
  let warnings = [];
  if (sums && sums.debit && sums.credit) {
    resolveDirections(ops, sums);
    warnings = controlSumWarnings(ops, sums);
  }

  return { ops, header, ownAccount, warnings };
}

function buildHeader(firstPage) {
  const lines = String(firstPage || "").split(/\r?\n/);
  let account = null, name = null, inn = null;
  for (const raw of lines) {
    const l = raw.trim();
    let m = /^Номер счета\s*:?\s*(\d{20})/i.exec(l);
    if (m) account = m[1];
    m = /^Клиент\s*:?\s*(.+)$/i.exec(l);
    if (m) {
      const rest = m[1];
      const innM = /ИНН\s*\/?\s*КИО\s*:?\s*(\d{10,12})/i.exec(rest);
      if (innM) inn = innM[1];
      name = clean(rest.replace(/ИНН\s*\/?\s*КИО\s*:?.*$/i, ""));
    }
    if (account && name) break;
  }
  return {
    bank: "ПАО «БАНК УРАЛСИБ»",
    account,
    clientName: name,
    clientInn: inn,
  };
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
  const fm = BLOCK_START.exec(block.first);
  if (!fm) return null;
  const docNumber = fm[1];
  const date = fm[3]; // дата операции
  const headTail = (fm[4] || "").trim();

  const joined = (headTail + "\n" + block.rest.join("\n")).replace(/[ \u00A0]+/g, " ").trim();

  // Реквизиты корреспондента: счёт-20 + ИНН(10/12) + БИК-9 + сумма.
  const req = /(\d{20})\s+(\d{10,12})\s+(\d{9})\s+(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})/.exec(joined);
  if (!req) return null;
  const acc = req[1];
  const inn = req[2];
  const bik = req[3];
  const amount = parseAmt(req[4]);
  if (amount == null) return null;

  // Контрагент: всё до реквизитов.
  const nameText = joined.slice(0, req.index).trim();
  const counterparty = clean(nameText) || null;

  // Назначение: всё после суммы до конца блока.
  const afterAmt = joined.slice(req.index + req[0].length);
  const purpose = clean(afterAmt);

  const tf = directionForTransfer(purpose, ownAccount);
  let direction;
  if (tf) direction = tf;
  else if (isDebit(purpose)) direction = "debit";
  else direction = isCredit(purpose) ? "credit" : "debit";

  return {
    date,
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

function isCredit(p) { return p ? CREDIT_MARKERS.some((re) => re.test(p)) : false; }
function isDebit(p) { return p ? DEBIT_MARKERS.some((re) => re.test(p)) : false; }

// «Обороты: 3 259 655,68 3 259 257,36» — дебет, кредит.
function parseTurnovers(text) {
  const m = /Обороты\s*:?\s*(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})\s+(\d{1,3}(?:[ \u00A0]?\d{3})*,\d{2})/i.exec(text);
  if (!m) return null;
  return { debit: parseAmt(m[1]), credit: parseAmt(m[2]) };
}

function resolveDirections(ops, sums) {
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

module.exports = { parse, formatId: "uralsib" };
};
defs["parsers/vtb.cjs"] = function (module, exports, require) {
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
};
defs["analysis/analyze.cjs"] = function (module, exports, require) {
"use strict";

// Расчёт ключевых показателей и выявление рисков по проводкам.
// Логика соответствует образцу «Отчёт о проверке банковской выписки» (Bank Analyzer).
//
// Аномалии возвращаются как объекты:
//   { level, risk, text, reason, detail }
//   level  — critical | warning | info | stub (уровень отображения)
//   risk   — «Критический» | «Высокий» | «Средний» | «Инфо» (градация карты рисков)
//   text   — заголовок признака
//   reason — почему это риск и что требуется (всегда «основание для проверки, а не факт»)
//   detail — фактическая сводка по данным выписки (если вычислима)
// stub-признаки (задел) требуют внешних источников и отдельно помечаются.

const RUBS = (n) => Math.round(n * 100) / 100;
const { categorize } = require("./categorize.cjs");
const { categorizeOp } = require("./categorize.cjs");
const { buildConclusion } = require("./report.cjs");

// Стандартная оговорка о статусе признака (основание для проверки, а не факт).
const NOTE = "основание для проверки, а не факт — требует обязательной перепроверки и подтверждения";

function anom(level, risk, text, reason, detail, stats) {
  return { level, risk, text, reason, detail, stats: stats || null };
}

function analyze(ops, ownAccount, header) {
  const credit = ops.filter((o) => o.direction === "credit");
  const debit = ops.filter((o) => o.direction === "debit");

  const sumCredit = RUBS(credit.reduce((a, o) => a + o.amount, 0));
  const sumDebit = RUBS(debit.reduce((a, o) => a + o.amount, 0));

  // Контрагенты (по названию+ИНН)
  const counterps = buildCounterpartyStats(ops);

  // Поступления и списания по месяцам
  const byMonth = monthlySeries(ops);
  // Обзор по годам
  const byYear = yearlySeries(ops);

  // Категоризация операций
  const cat = categorize(ops);
  const noDescriptionOps = ops.filter((o) => !(o.purpose || "").trim());
  // Комиссии банка (сумма операций категории "bank")
  const bankCat = cat.byCategory.find((c) => c.id === "bank");
  const commissions = bankCat ? RUBS(bankCat.debit + bankCat.credit) : 0;

  // Очищенная выручка — реальные поступления от деятельности (продажи товаров/услуг,
  // эквайринг, взносы наличными), без технических зачислений (переводы между своими
  // счетами, займы/кредиты и их возвраты, агентские/транзитные, возвраты средств).
  const cleanedRevenue = splitCleanedRevenue(ops);

  const kpi = {
    creditTotal: sumCredit,
    debitTotal: sumDebit,
    turnover: RUBS(sumCredit + sumDebit),
    netResult: RUBS(sumCredit - sumDebit),
    opsCount: ops.length,
    creditOps: credit.length,
    debitOps: debit.length,
    counterparties: counterps.credit.size + counterps.debit.size,
    avgCredit: credit.length ? RUBS(sumCredit / credit.length) : 0,
    avgDebit: debit.length ? RUBS(sumDebit / debit.length) : 0,
    avgOperation: ops.length ? RUBS((sumCredit + sumDebit) / ops.length) : 0,
    cleanedRevenue: RUBS(cleanedRevenue.sum),
    cleanedRevenueOps: cleanedRevenue.ops,
    cleanedRevenueShare: sumCredit ? RUBS((cleanedRevenue.sum / sumCredit) * 100) : 0,
    cleanedRevenueVat: RUBS(cleanedRevenue.vat),
    cleanedRevenueDeductions: RUBS(cleanedRevenue.deductionsSum),
    cashShareInCleaned: cleanedRevenue.sum ? RUBS((cleanedRevenue.cash / cleanedRevenue.sum) * 100) : 0,
    commissions,
    noDescription: noDescriptionOps.length,
    byMonth,
    byYear,
  };

  const anomalies = {
    critical: [],
    warning: [],
    info: [],
    stub: [],
  };
  const A = (level, risk, text, reason, detail, stats) => anomalies[level].push(anom(level, risk, text, reason, detail, stats));

  // Предупреждения о целостности выписки: контрольные суммы из шапки против
  // разобранных проводок (их возвращают парсеры в warnings[]).
  if (header && Array.isArray(header.warnings)) {
    for (const w of header.warnings) {
      if (!w) continue;
      anomalies.warning.push(anom("warning", "Средний", "Целостность выписки",
        "Контрольные обороты, указанные в выписке, не совпадают с суммой разобранных проводок — возможна неполная выписка или ошибка разбора.", String(w),
        { count: 1, opsAffected: ops.length, sumAffected: sumCredit + sumDebit }));
    }
  }

  // -------------------- Компьютируемые признаки (по данным выписки) --------------------

  // 1. Транзит: парное поступление→списание в окне 1–3 дня у одного контрагента (70–110%).
  {
    // Группируем списания по контрагенту (название+ИНН).
    const outByCtr = {};
    for (const o of debit) {
      if (!hasCounterparty(o)) continue;
      const k = key(o);
      (outByCtr[k] = outByCtr[k] || []).push(o);
    }
    // Для каждого поступления ищем соответствующее списание тому же контрагенту
    // в течение 0–3 дней, сумма 70–110% от поступления.
    const transit = [];
    for (const c of credit) {
      if (!hasCounterparty(c)) continue;
      const k = key(c);
      const outs = outByCtr[k] || [];
      if (!outs.length) continue;
      const cDate = c.date;
      for (const o of outs) {
        const d = daysDiff(cDate, o.date);
        if (d < 0 || d > 3) continue;
        const ratio = o.amount / (c.amount || 1);
        if (ratio >= 0.7 && ratio <= 1.1) {
          transit.push({ counterparty: c.counterparty, sum: c.amount, dayGap: d });
          break; // одно соответствие на поступление
        }
      }
    }
    if (transit.length > 0) {
      const sum = RUBS(transit.reduce((a, t) => a + t.sum, 0));
      A(
        "warning", "Высокий", "Транзит (приход→уход 1–3 дня)",
        `Сопоставимые поступления и списания одних контрагентов за 1–3 дня могут означать прогон средств. ${NOTE}.`,
        `${transit.length} сопоставлений на ${fmtMoney(sum)} ₽`,
        { count: transit.length, opsAffected: transit.length * 2, sumAffected: sum }
      );
    }
  }

  // 2. Дробление под порог контроля (400–599 тыс, прижатые к 600 тыс / 115-ФЗ).
  {
    const near = debit.filter((o) => hasCounterparty(o) && o.amount >= 400000 && o.amount < 600000);
    // Группируем по контрагенту; внутри — по дням (сколько платежей в день).
    const byCtr = {};
    for (const o of near) {
      const k = key(o);
      if (!byCtr[k]) byCtr[k] = { name: o.counterparty, inn: o.counterpartyInn, ops: [], days: {} };
      byCtr[k].ops.push(o);
      byCtr[k].days[o.date] = (byCtr[k].days[o.date] || 0) + 1;
    }
    // «Дробление» — не просто 2 платежа в один день (это бывает в обычных закупках),
    // а повторяющаяся серия прижатых к порогу сумм одному получателю, заметная в обороте:
    //   - ≥ 3 платежей в один день, либо
    //   - ≥ 2 дней с повторами (≥ 2 платежей в день), либо
    //   - 2 платежа в один день, и их сумма ≥ 25% списаний (или ≥ 5% оборота).
    const clusters = [];
    for (const k of Object.keys(byCtr)) {
      const v = byCtr[k];
      const dayCounts = Object.values(v.days);
      const maxPerDay = Math.max.apply(null, dayCounts);
      const repeatDays = dayCounts.filter((n) => n >= 2).length;
      const sumAll = RUBS(v.ops.reduce((a, o) => a + o.amount, 0));
      const shareDebit = sumDebit ? sumAll / sumDebit : 0;
      const shareTurn = kpi.turnover ? sumAll / kpi.turnover : 0;
      const strong = maxPerDay >= 3 || repeatDays >= 2 || (maxPerDay >= 2 && (shareDebit >= 0.25 || shareTurn >= 0.05));
      if (strong) clusters.push(v);
    }
    if (clusters.length > 0) {
      const first = clusters[0];
      const sum = RUBS(first.ops.reduce((a, o) => a + o.amount, 0));
      const clusterOps = clusters.reduce((a, c) => a + c.ops.length, 0);
      const clusterSum = RUBS(clusters.reduce((a, c) => a + c.ops.reduce((x, o) => x + o.amount, 0), 0));
      A(
        "critical", "Критический", "Дробление под порог 115-ФЗ",
        `Несколько платежей по 400–599 тыс ₽ одному получателю за короткий срок прижаты к порогу контроля 600 тыс ₽. ${NOTE}.`,
        `выявлено у ${clusters.length} контрагентов; напр. «${first.name}» сумма ${fmtMoney(sum)} ₽`,
        { count: clusters.length, opsAffected: clusterOps, sumAffected: clusterSum }
      );
    }
  }

  // 3. Займы без возврата.
  {
    const LOAN_RE = /выдача займа|предостав.*займ|предоставлени.*займ|(?<![а-яё])за[её]м(?![а-яё])|(?<![а-яё])займ|выдан.*займ/i;
    const loans = debit.filter((o) => LOAN_RE.test(o.purpose || ""));
    if (loans.length) {
      // Есть ли возвраты займов (поступления с маркером возврата) тем же контрагентам.
      const loanCtrKeys = new Set(loans.map((o) => key(o)));
      const returns = credit.filter((o) => /возврат займа|возврат.*займ|погашен.*займ|возврат.*кредит/i.test(o.purpose || "") && loanCtrKeys.has(key(o)));
      const sum = RUBS(loans.reduce((a, o) => a + o.amount, 0));
      if (returns.length === 0 || returns.length < loans.length) {
        A(
          "warning", "Высокий", "Займы без возврата",
          `Выдача займов физическим лицам/молодым организациям без видимых обратных поступлений. ${NOTE}.`,
          `займы на ${fmtMoney(sum)} ₽ (${loans.length} оп.), обратных возвратов: ${returns.length}`,
          { count: loans.length, opsAffected: loans.length, sumAffected: sum }
        );
      } else {
        A(
          "info", "Средний", "Займовые операции",
          `Обороты по займам присутствуют; проверяется полнота возвратов. ${NOTE}.`,
          `${loans.length} оп. на ${fmtMoney(sum)} ₽`,
          { count: loans.length, opsAffected: loans.length, sumAffected: sum }
        );
      }
    }
  }

  // 4. Круглые суммы (кратные 100 000).
  {
    const roundOps = ops.filter((o) => o.amount >= 100000 && o.amount % 100000 === 0);
    const roundSum = RUBS(roundOps.reduce((a, o) => a + o.amount, 0));
    const share = kpi.turnover ? (roundSum / kpi.turnover) * 100 : 0;
    if (roundOps.length > 0) {
      A(
        "info", "Средний", "Круглые суммы",
        `Платежи ровными суммами («за консультационные услуги» и т.п.) — повод запросить первичные документы. ${NOTE}.`,
        `${roundOps.length} оп. на ${fmtMoney(roundSum)} ₽ (${share.toFixed(1)}% оборота)`,
        { count: roundOps.length, opsAffected: roundOps.length, sumAffected: roundSum }
      );
    }
  }

  // 5. Нетипичная сумма у контрагента (>5× средней для него).
  {
    const perCtr = aggregateByCounterparty(debit);
    const unusual = [];
    for (const [, v] of perCtr) {
      if (v.ops < 3) continue;
      const avg = v.sum / v.ops;
      const big = v.list.find((o) => o.amount > avg * 5 && o.amount > 100000);
      if (big && v.list.length >= 3) unusual.push({ text: `${v.name}: 1 платеж ${fmtMoney(big.amount)} ₽ при средней ~${fmtMoney(avg)} ₽`, amount: big.amount });
    }
    for (const u of unusual.slice(0, 5)) {
      A("info", "Средний", "Нетипичная сумма у контрагента",
        `Резко отличающаяся сумма по одному контрагенту может указывать на разовую схему. ${NOTE}.`, u.text,
        { count: 1, opsAffected: 1, sumAffected: u.amount });
    }
  }

  // 6. Околонулевой остаток при большом обороте (средства не накапливаются).
  {
    const net = RUBS(sumCredit - sumDebit);
    if (kpi.turnover > 1_000_000 && Math.abs(net) < kpi.turnover * 0.01) {
      A("warning", "Высокий", "Околонулевой чистый поток",
        `Поступления и списания практически равны, средства на счёте не накапливаются. ${NOTE}.`,
        `чистый результат ${fmtMoney(net)} ₽ при обороте ${fmtMoney(kpi.turnover)} ₽`);
    }
  }

  // 7. Платежи за третьих лиц.
  {
    const thirdParty = ops.filter((o) => /за третьих лиц|за 3-х лиц|за третье лицо/i.test(o.purpose || ""));
    if (thirdParty.length > 0) {
      const s = RUBS(thirdParty.reduce((a, o) => a + o.amount, 0));
      A("critical", "Критический", "Платежи за третьих лиц",
        `Деньги должника гасят обязательства других лиц — возможен вывод или кредитование аффилированных структур. ${NOTE}.`,
        `${thirdParty.length} оп. на ${fmtMoney(s)} ₽`,
        { count: thirdParty.length, opsAffected: thirdParty.length, sumAffected: s });
    }
  }

  // 8. Разовые контрагенты с крупной суммой.
  {
    const oneOff = [];
    const countByCtr = {};
    const sumByCtr = {};
    const innByCtr = {};
    for (const o of ops) {
      if (!o.counterparty) continue;
      const k = key(o);
      countByCtr[k] = (countByCtr[k] || 0) + 1;
      sumByCtr[k] = (sumByCtr[k] || 0) + o.amount;
      if (!innByCtr[k] && o.counterpartyInn) innByCtr[k] = o.counterpartyInn;
    }
    for (const k of Object.keys(countByCtr)) {
      if (countByCtr[k] === 1 && sumByCtr[k] > 100000) oneOff.push({ name: k.split("|")[0], inn: innByCtr[k] || null, sum: sumByCtr[k] });
    }
    if (oneOff.length > 0) {
      const detail = oneOff.slice(0, 3).map((r) => (r.inn ? `${r.name}, ИНН ${r.inn}` : r.name)).join("; ");
      const oneOffSum = RUBS(oneOff.reduce((a, r) => a + (r.sum || 0), 0));
      A("info", "Средний", "Разовые контрагенты с крупной суммой",
        `Единовременный крупный платёж контрагенту без истории отношений. ${NOTE}.`,
        `${oneOff.length} (${detail}${oneOff.length > 3 ? `, …` : ""})`,
        { count: oneOff.length, opsAffected: oneOff.length, sumAffected: oneOffSum });
    }
  }

  // 9. Операции в выходные.
  {
    const weekend = ops.filter((o) => isWeekend(o.date));
    if (weekend.length > 0) {
      A("info", "Инфо", "Операции в выходные",
        `Проведение операций в нерабочие дни может быть признаком нестандартных расчётов. ${NOTE}.`, `${weekend.length} оп.`,
        { count: weekend.length, opsAffected: weekend.length, sumAffected: RUBS(weekend.reduce((a, o) => a + o.amount, 0)) });
    }
  }

  // 10. Концентрация потока на 1–2 контрагентах.
  {
    const topByCredit = topCounterparties(credit, 2);
    const topByDebit = topCounterparties(debit, 2);
    const condC = topByCredit.reduce((a, v) => a + v.sum, 0) / (sumCredit || 1);
    const condD = topByDebit.reduce((a, v) => a + v.sum, 0) / (sumDebit || 1);
    if (condC > 0.6 || condD > 0.6) {
      const fmt = (arr, total) => arr.map((v) => `${v.name} (${v.inn || "—"}) — ${total ? (v.sum / total * 100).toFixed(0) : 0}%`).join("; ");
      const creditDetail = topByCredit.length ? `поступления: ${fmt(topByCredit, sumCredit)}` : "";
      const debitDetail = topByDebit.length ? `списания: ${fmt(topByDebit, sumDebit)}` : "";
      const details = [creditDetail, debitDetail].filter(Boolean).join("; ");
      A("warning", "Высокий", "Концентрация потока",
        `Львиная доля оборотов идёт через 1–2 контрагентов — возможна аффилированность или искусственное перераспределение средств. ${NOTE}.`,
        `топ-2 по поступлениям — ${(condC * 100).toFixed(0)}%, по списаниям — ${(condD * 100).toFixed(0)}%. ${details}`);
    }
  }

  // 11. Высокая доля наличных в поступлениях.
  {
    const cashShare = kpi.cashShareInCleaned || 0;
    if (cashShare > 20) {
      const cashSum = cleanedRevenue.cash || 0;
      const cashOps = (cleanedRevenue.inOps || []).filter((x) => x.category === "cash").length;
      A("warning", "Высокий", "Высокая доля наличных",
        `Значительная часть выручки поступает наличными без документального подтверждения источников. ${NOTE}.`,
        `${cashShare.toFixed(1)}% очищенной выручки`,
        { count: Math.max(1, cashOps), opsAffected: cashOps, sumAffected: cashSum });
    }
  }

  // 12. Следы имущества (косвенный признак наличия активов).
  {
    const assetOps = ops.filter((o) => /госпошлин|пошлин.*регистрац|регистрационн|налог на имущество|транспортный налог|земельн.*налог|инвентар|регистрация.*транспорт/i.test(o.purpose || ""));
    if (assetOps.length > 0) {
      const s = RUBS(assetOps.reduce((a, o) => a + o.amount, 0));
      A("info", "Средний", "Следы имущества (активы)",
        `Платежи, связанные с регистрацией или налогами на имущество/транспорт, указывают на возможное наличие активов — требуют отдельной проверки. ${NOTE}.`,
        `${assetOps.length} оп. на ${fmtMoney(s)} ₽`,
        { count: assetOps.length, opsAffected: assetOps.length, sumAffected: s });
    }
  }

  // 13. Несоответствие назначения платежа профилю (базовая версия).
  {
    const notGoodsDebit = cat.byCategory.filter((c) => c.id === "other" || c.id === "transfers").reduce((a, c) => a + c.debit, 0);
    const debitShare = sumDebit ? (notGoodsDebit / sumDebit) * 100 : 0;
    // При большом обороте и значительной доле «прочих»/«переводов» среди расходов
    // при поступлениях в основном товарах/эквайринге — возможно несоответствие.
    const creditGoods = cat.byCategory.filter((c) => c.id === "goods" || c.id === "ekvairing").reduce((a, c) => a + c.credit, 0);
    const creditShare = sumCredit ? (creditGoods / sumCredit) * 100 : 0;
    if (debitShare > 40 && creditShare > 50) {
      A("info", "Средний", "Несоответствие назначения профилю",
        `Поступления в основном за профильный товар/услуги, а списания заметно уходят в «прочее»/«переводы», не связанные с профилем бизнеса. ${NOTE}.`,
        `расходы вне профиля — ${debitShare.toFixed(0)}% списаний`);
    }
  }

  // 14. Пробелы и дубли данных (целостность выписки).
  {
    const seen = new Map();
    let dups = 0;
    for (const o of ops) {
      // № документа входит в ключ: однотипные платежи по разным платёжным
      // поручениям в один день — не дубли.
      const doc = o.docNumber == null ? "" : String(o.docNumber).trim();
      const k = `${o.date}|${o.amount}|${key(o)}|${o.direction}|${doc}`;
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    for (const v of seen.values()) if (v > 1) dups += v - 1;
    // Пропуски дат между первой и последней проводкой (по календарю внутри периода — упрощённо).
    if (dups > 0) {
      A("info", "Инфо", "Дубли операций в выписке",
        `Повторяющиеся проводки могут искажать итоговые обороты. ${NOTE}.`,
        `найдено ${dups} подозрительных дублей`,
        { count: dups, opsAffected: Math.min(ops.length, dups * 2), sumAffected: 0 });
    }
  }

  // 10. Топ контрагентов (поступления и списания) — для отчёта
  const topCredit = topCounterparties(credit, 10);
  const topDebit = topCounterparties(debit, 12);

  // -------------------- Признаки-заделы (требуют внешних данных) --------------------
  // Отображаются как «не вычисляются автоматически» — требуется внешний источник.
  const stub = [
    anom("stub", "Критический", "Контрагенты-однодневки",
      "Необходима сверка с ЕГРЮЛ: дата регистрации/ликвидации получателя, банкротство, негативные перечни (база ЦБ). Автоматически по выписке не определяется.", null),
    anom("stub", "Высокий", "Платежи выше выручки получателя",
      "Требуется годовая бухгалтерская отчётность получателя для сравнения с платежами. Автоматически по выписке не определяется.", null),
    anom("stub", "Высокий", "Расчёты с нерезидентами / рискованными юрисдикциями",
      "Требуются код валютной операции, ИНН нерезидента и страна регистрации. Автоматически по выписке не определяется.", null),
    anom("stub", "Высокий", "Всплеск списаний перед банкротством",
      "Требуются внешние события (заявление о банкротстве). Автоматически по выписке не определяется.", null),
    anom("stub", "Средний", "Платежи в далёкие неграничащие регионы",
      "Требуются адреса контрагентов из ЕГРЮЛ и оценка их «неблагополучия». Автоматически по выписке не определяется.", null),
    anom("stub", "Высокий", "Криптовалюта / P2P / «серые» перечни",
      "Требуются внешние перечни (криптобиржи, P2P, серые списки). Автоматически по выписке не определяется.", null),
  ];
  anomalies.stub.push(...stub);

  // -------------------- Оценка уровня риска --------------------
  // Вероятностная модель: каждый признак даёт вероятность p = уверенность × материальность,
  // итог — вероятность хотя бы одной находки: 1 − Π(1 − p). Учитывает число находок,
  // долю операций/оборота и объём выписки (поправка на доказательность для структурных).
  const RISK_CONF = { 'Критический': 0.70, 'Высокий': 0.40, 'Средний': 0.15, 'Инфо': 0.04 };
  const RISK_K0 = 1.5;          // насыщение по числу находок: k=1 → 49%, k=10 → 99%
  const RISK_COV_FULL = 0.05;   // 5% операций или оборота — полная материальность
  const RISK_PF_OPS = 60;       // структурным признакам верим с 60 операций
  const RISK_PF_DAYS = 90;      // или с 90 дней периода
  const RISK_THRESHOLDS = { high: 45, medium: 15 }; // пороги в процентах (score = prob × 100), откалиброваны на реальных выписках
  const STRUCTURAL_SIGNS = new Set([
    'Околонулевой чистый поток', 'Концентрация потока', 'Несоответствие назначения профилю',
  ]);
  // Структурные признаки (форма всей выписки) на реальных данных срабатывают часто:
  // понижаем их уверенность вдвое, иначе 2 обычных структурных признака дают «Высокий».
  const STRUCT_CONF_FACTOR = 0.5;
  const allComputer = [
    ...(anomalies.critical || []),
    ...(anomalies.warning || []),
    ...(anomalies.info || []),
  ];
  const totalOpsForRisk = ops.length || 1;
  const totalTurnForRisk = (sumCredit + sumDebit) || 1;
  const periodDays = periodDaysOf(ops);
  let surv = 1;
  const riskParts = [];
  for (const x of allComputer) {
    let conf = RISK_CONF[x.risk] || 0;
    if (STRUCTURAL_SIGNS.has(x.text)) conf *= STRUCT_CONF_FACTOR;
    const st = x.stats || { count: 1, opsAffected: 0, sumAffected: 0 };
    let mat;
    if (STRUCTURAL_SIGNS.has(x.text)) {
      mat = Math.min(1, Math.max(totalOpsForRisk / RISK_PF_OPS, periodDays / RISK_PF_DAYS));
    } else {
      const k = Math.max(1, st.count || 1);
      const share = Math.max((st.opsAffected || 0) / totalOpsForRisk, (st.sumAffected || 0) / totalTurnForRisk);
      const cov = Math.min(1, share / RISK_COV_FULL);
      mat = (1 - Math.exp(-k / RISK_K0)) * cov;
    }
    const p = conf * mat;
    surv *= (1 - p);
    riskParts.push({
      risk: x.risk, text: x.text, conf: Math.round(conf * 100), count: st.count || 1,
      opsAffected: st.opsAffected || 0, sumAffected: st.sumAffected || 0,
      materiality: Math.round(mat * 1000) / 1000, p: Math.round(p * 1000) / 10, weight: Math.round(p * 100),
    });
  }
  riskParts.sort((a, b) => b.weight - a.weight);
  const riskProb = 1 - surv;
  const riskScore = Math.round(riskProb * 100);
  const riskLevel = riskScore >= RISK_THRESHOLDS.high ? 'Высокий' : riskScore >= RISK_THRESHOLDS.medium ? 'Средний' : 'Низкий';
  const riskFactors = riskParts;
  const riskCounts = {
    critical: anomalies.critical.length,
    high: anomalies.warning.length,
    medium: anomalies.info.filter((x) => x.risk === 'Средний').length,
    info: anomalies.info.filter((x) => x.risk === 'Инфо').length,
  };

  return {
    kpi,
    anomalies,
    risk: { level: riskLevel, score: riskScore, probability: riskProb, counts: riskCounts, confidence: RISK_CONF, thresholds: RISK_THRESHOLDS, factors: riskFactors, parts: riskParts },
    topCredit,
    topDebit,
    structure: {
      byCategory: cat.byCategory,
      creditByCategory: cat.creditByCategory,
      debitByCategory: cat.debitByCategory,
    },
    conclusion: buildConclusion(kpi, cat, ops.length),
    cleanedRevenue: {
      sum: cleanedRevenue.sum,
      ops: cleanedRevenue.ops,
      cash: cleanedRevenue.cash,
      vat: cleanedRevenue.vat,
      gross: cleanedRevenue.gross,
      deductionsSum: cleanedRevenue.deductionsSum,
      inOps: cleanedRevenue.inOps.map((x) => ({ ...x.op, category: x.category, vat: x.vat, net: x.net })),
      excludedOps: cleanedRevenue.excludedOps.map((x) => ({ ...x.op, category: x.category, reason: x.reason })),
      deductions: cleanedRevenue.deductions.map((x) => ({ ...x.op, reason: x.reason })),
    },
  };
}

function key(o) {
  return `${o.counterparty}|${o.counterpartyInn || ""}`;
}

// Операции без контрагента (переводы между своими счетами, конвертация и т.п.)
// нельзя сравнивать между собой как одного «субъекта»: их ключ совпадает («|»).
function hasCounterparty(o) {
  if (!o) return false;
  const name = o.counterparty == null ? "" : String(o.counterparty).trim();
  const inn = o.counterpartyInn == null ? "" : String(o.counterpartyInn).trim();
  return Boolean(name || inn);
}

// Длительность периода выписки в днях (по датам операций DD.MM.YYYY).
function periodDaysOf(ops) {
  let min = null, max = null;
  for (const o of ops) {
    const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(o.date || "");
    if (!m) continue;
    const t = new Date(+m[3], +m[2] - 1, +m[1]).getTime();
    if (min === null || t < min) min = t;
    if (max === null || t > max) max = t;
  }
  if (min === null) return 0;
  return Math.max(1, Math.round((max - min) / 86400000) + 1);
}

function daysDiff(d1, d2) {
  // DD.MM.YYYY
  const p = (s) => s && /^\d{2}\.\d{2}\.\d{4}$/.test(s) ? new Date(+s.slice(6), +s.slice(3, 5) - 1, +s.slice(0, 2)) : null;
  const a = p(d1), b = p(d2);
  if (!a || !b) return 9999;
  return Math.round((b - a) / 86400000);
}

// Сумма НДС, выделенная в назначении платежа («В том числе НДС 22% — 452 640,16»,
// «В т.ч. НДС (5%) 49 928,91», «НДС 10 % - 319 090,91 руб.»). Если сумма НДС
// не указана или сказано «без НДС / НДС не облагается» — 0.
function extractVatAmount(purpose) {
  const s = String(purpose || "");
  const re = /НДС/ig;
  let m;
  while ((m = re.exec(s)) !== null) {
    const tail = s.slice(m.index, m.index + 80);
    if (/не облага|не предусмотр|без налог/i.test(tail.slice(0, 20))) continue;
    const numRe = /\d[\d\s\u00A0]*(?:[.,-]\d{1,2})?/g;
    let nm;
    while ((nm = numRe.exec(tail)) !== null) {
      const after = tail.slice(nm.index + nm[0].length).trimStart();
      if (after.startsWith("%")) continue;
      const n = parseMoneyToken(nm[0]);
      if (n > 0) return n;
    }
  }
  return 0;
}

function parseMoneyToken(tok) {
  let t = String(tok).replace(/[\s\u00A0]/g, "").replace(",", ".").replace(/-/g, ".");
  const parts = t.split(".");
  if (parts.length > 1) t = parts.slice(0, -1).join("") + "." + parts[parts.length - 1];
  const n = parseFloat(t);
  return isFinite(n) ? n : 0;
}

// Прочие доходы (не выручка): штрафы, пени, неустойки, проценты, дивиденды,
// субсидии, возмещение НДС, взносы в УК, продажа ОС/имущества.
function isOtherIncome(purpose) {
  const p = String(purpose || "");
  if (/удерж[а-яё.]*\s*штраф/i.test(p)) return false;
  return /(?<![а-яё])штраф|неустойк|(?<![а-яё])пен[яи](?![а-яё])|дивиденд|субсиди|(?<![а-яё])процент|возмещени[ея]\s+(?:ндс|налог)|взнос[а-яё]*\s+(?:в\s+)?уставн|вклад[а-яё]*\s+(?:в\s+)?уставн|(?<!купли-)продаж[а-яё]*\s+(?:основн|имуществ|автомобил|транспорт|оборудован)/i.test(p);
}

// Возвраты покупателям: исходящие платежи «возврат …» (кроме займов, долгов,
// кредитов и ошибочных платежей).
function isBuyerRefund(purpose) {
  const p = String(purpose || "");
  if (!/возврат|возмещени[ея]/i.test(p)) return false;
  if (/займ|заём|кредит|долг|ошибочн/i.test(p)) return false;
  return true;
}

// Ретро-бонусы, премии и скидки покупателям (исходящие выплаты).
function isBuyerBonus(purpose) {
  const p = String(purpose || "");
  if (/страхов|заработ|работник|сотрудник|премирован/i.test(p)) return false;
  return /выплат[а-яё]*[^.]{0,25}(?:преми|скидк|бонус)|(?:преми[яи]|скидк|бонус|ретро)[^.]{0,30}(?:покупател|клиент|заказчик|поставк|объ[её]м|товарооборот)|(?:покупател|клиент|заказчик)[^.]{0,20}(?:преми|скидк|бонус)/i.test(p);
}

function splitCleanedRevenue(ops) {
  const inOps = [];
  const excludedOps = [];
  const deductions = [];
  for (const o of ops) {
    const purpose = o.purpose || "";
    if (o.direction !== "credit") {
      // Возвраты покупателям и ретро-бонусы/скидки — уменьшают выручку.
      if (o.direction === "debit" && (isBuyerRefund(purpose) || isBuyerBonus(purpose))) {
        deductions.push({ op: o, reason: isBuyerRefund(purpose) ? "Возврат покупателю" : "Бонус/скидка покупателю" });
      }
      continue;
    }
    const c = categorizeOp(o);
    // Собственные счета, займы, транзит, агентские, возвраты — не выручка.
    const techRe = /сво[йя] (?:счет|счета)|между сво|собственн[ыо][йм].*счет|на (?:мой|наш) счет|возврат займа|предостав.*зай|(?<![а-яё])за[её]м(?![а-яё])|(?<![а-яё])займ|погашен.*займ|выдача займа|внутрибанк|межбанк|за третьих лиц|за 3-х лиц|(?<![а-яё])возврат(?![а-яё])(?!\s+покупк)/i;
    const isTech = techRe.test(purpose);
    if (isTech) {
      excludedOps.push({ op: o, category: c, reason: "Техническая операция (внутри банка / займы / транзит / возвраты)" });
      continue;
    }
    if (isOtherIncome(purpose)) {
      excludedOps.push({ op: o, category: c, reason: "Прочий доход (не выручка: штрафы, пени, проценты, продажа ОС и т. п.)" });
      continue;
    }
    if (c === "goods" || c === "ekvairing" || c === "cash") {
      const vat = Math.min(extractVatAmount(purpose), o.amount || 0);
      inOps.push({ op: o, category: c, vat, net: RUBS((o.amount || 0) - vat) });
    } else {
      excludedOps.push({ op: o, category: c, reason: "Категория не относится к выручке (не товары/услуги, не эквайринг, не наличные)" });
    }
  }
  const gross = RUBS(inOps.reduce((a, x) => a + x.op.amount, 0));
  const vat = RUBS(inOps.reduce((a, x) => a + x.vat, 0));
  const deductionsSum = RUBS(deductions.reduce((a, x) => a + x.op.amount, 0));
  const sum = RUBS(gross - vat - deductionsSum);
  const cash = RUBS(inOps.filter((x) => x.category === "cash").reduce((a, x) => a + x.net, 0));
  return { inOps, excludedOps, deductions, sum, ops: inOps.length, cash, vat, gross, deductionsSum };
}

function buildCounterpartyStats(ops) {
  const credit = new Map();
  const debit = new Map();
  for (const o of ops) {
    const k = key(o);
    const target = o.direction === "credit" ? credit : debit;
    if (!o.counterparty) continue;
    if (!target.has(k)) target.set(k, { name: o.counterparty, inn: o.counterpartyInn, ops: 0, sum: 0 });
    const v = target.get(k);
    v.ops++;
    v.sum = RUBS(v.sum + o.amount);
  }
  return { credit, debit };
}

function aggregateByCounterparty(ops) {
  const m = new Map();
  for (const o of ops) {
    if (!o.counterparty) continue;
    const k = key(o);
    if (!m.has(k)) m.set(k, { name: o.counterparty, sum: 0, ops: 0, list: [] });
    const v = m.get(k);
    v.sum += o.amount;
    v.ops++;
    v.list.push(o);
  }
  return m;
}

function yearlySeries(ops) {
  const years = {};
  for (const o of ops) {
    if (!o.date) continue;
    const y = o.date.slice(6);
    const mo = o.date.slice(3, 5);
    years[y] = years[y] || { year: y, credit: 0, debit: 0, ops: 0, mset: new Set() };
    years[y].ops++;
    years[y].mset.add(mo);
    o.direction === "credit" ? (years[y].credit = RUBS(years[y].credit + o.amount)) : (years[y].debit = RUBS(years[y].debit + o.amount));
  }
  const arr = Object.values(years).sort((a, b) => (a.year < b.year ? -1 : 1));
  for (const y of arr) {
    y.net = RUBS(y.credit - y.debit);
    y.months = y.mset.size;
    delete y.mset;
  }
  return arr;
}

function monthlySeries(ops) {
  const months = {};
  for (const o of ops) {
    if (!o.date) continue;
    const m = o.date.slice(3);
    months[m] = months[m] || { credit: 0, debit: 0, ops: 0 };
    months[m].ops++;
    o.direction === "credit" ? (months[m].credit = RUBS(months[m].credit + o.amount)) : (months[m].debit = RUBS(months[m].debit + o.amount));
  }
  return Object.entries(months)
    .sort(([a], [b]) => numKey(a) - numKey(b))
    .map(([m, v]) => ({ month: m, ...v }));
}

function numKey(mmyyyy) {
  const [mm, yyyy] = mmyyyy.split(".").map(Number);
  return yyyy * 100 + mm;
}

function topCounterparties(ops, limit) {
  const m = new Map();
  for (const o of ops) {
    if (!o.counterparty) continue;
    const k = key(o);
    if (!m.has(k)) m.set(k, { name: o.counterparty, inn: o.counterpartyInn, sum: 0, ops: 0 });
    const v = m.get(k);
    v.sum = RUBS(v.sum + o.amount);
    v.ops++;
  }
  const all = [...m.values()].sort((a, b) => b.sum - a.sum);
  // Доля считается от общего объёма по всем контрагентам, а не от суммы топа:
  // иначе сумма долей показанного топа всегда 100% и ничего не значит.
  const total = all.reduce((a, v) => a + v.sum, 0);
  const arr = all.slice(0, limit);
  for (const v of arr) v.sharePct = total ? (v.sum / total) * 100 : 0;
  return arr;
}

// Нерабочие дни по производственному календарю РФ (пятидневка), 2025–2026:
// праздничные дни (ст. 112 ТК РФ) и перенесённые выходные
// (ПП РФ от 04.10.2024 № 1335 — 2025, ПП РФ от 24.09.2025 № 1466 — 2026).
const RU_HOLIDAYS = {
  2025: ["01.01", "02.01", "03.01", "04.01", "05.01", "06.01", "07.01", "08.01", "23.02", "08.03", "01.05", "02.05", "08.05", "09.05", "12.06", "13.06", "03.11", "04.11", "31.12"],
  2026: ["01.01", "02.01", "03.01", "04.01", "05.01", "06.01", "07.01", "08.01", "09.01", "23.02", "08.03", "09.03", "01.05", "09.05", "11.05", "12.06", "04.11", "31.12"],
};

function isWeekend(ddmmyyyy) {
  if (!ddmmyyyy) return false;
  const [d, m, y] = ddmmyyyy.split(".").map(Number);
  const date = new Date(y, m - 1, d);
  const day = date.getDay();
  if (day === 0 || day === 6) return true;
  const norm = String(d).padStart(2, "0") + "." + String(m).padStart(2, "0");
  const list = RU_HOLIDAYS[y];
  return !!list && list.indexOf(norm) >= 0;
}

function fmtMoney(n) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(n);
}

module.exports = { analyze };
};
defs["analysis/categorize.cjs"] = function (module, exports, require) {
"use strict";

// Категоризация банковских операций по назначению платежа.
// Каждой операции присваивается категория (Переводы, Налоги, Зарплата,
// Банк/комиссии, Наличные, Оплата товаров и услуг, Прочее).
// Правила — по ключевым словам в назначении платежа, проверяются по приоритету.

const CATEGORIES = {
  transfers:   { id: "transfers",   label: "Переводы",               color: "#5aa7ff" },
  cash:        { id: "cash",        label: "Наличные",               color: "#ffb454" },
  taxes:       { id: "taxes",       label: "Налоги и сборы",         color: "#a78bfa" },
  salary:      { id: "salary",      label: "Зарплата",               color: "#35c48e" },
  bank:        { id: "bank",        label: "Банк (комиссии)",        color: "#e29398" },
  goods:       { id: "goods",       label: "Оплата товаров и услуг", color: "#4f7cff" },
  ekvairing:   { id: "ekvairing",   label: "Эквайринг (выручка)",    color: "#8dda71" },
  other:       { id: "other",       label: "Прочее",                 color: "#9aa3b2" },
};

// [id, [ключевые слова/регэкспы в НИЖНЕМ регистре]]. Проверяются по приоритету.
// Приоритет важен: "Зачисление средств...эквайринга" — выручка, а не комиссия.
// Границы слов: в JS \b понимает только [A-Za-z0-9_], поэтому для кириллицы
// проверяем «не буква» до/после явно: (?<![а-яё])…(?![а-яё]).
const RULES = [
  ["ekvairing",  [/эквайринг|мерчант|торговая выручка|зачисление средств по операциям|зачисление средств торгового|зачисление средств.*операциям/i]],
  ["taxes",      [/(?<!без\s)(?<![а-яё])налог|(?<![а-яё])фнс(?![а-яё])|казначейств|(?<![а-яё])уфк(?![а-яё])|(?<![а-яё])офк(?![а-яё])|(?<![а-яё])етс(?![а-яё])|един.?налог|страховые|страхов.*взнос|исполнительн|(?<![а-яё])одк(?![а-яё])|(?<![а-яё])сбор(?:ы|а|у|ом|е|ов)?(?![а-яё])|(?<![а-яё])(?:сфр|пфр|фомс)(?![а-яё])|спец.?счет/i]],
  ["salary",     [/заработн|зарплат|оплат.*труд|заработная плата|отпускн|пособие|по реестру/i]],
  ["cash",       [/наличн|снятие|взнос наличн|прием наличн|внесение наличн|снят.*атм|выдача наличн|возврат наличн/i]],
  ["bank",       [/^комисси|^п\s?лата за|^вознагражден.*банк|комисси.*банк|банк.*комисси|обслуж.*счет|обслуживани[ея]\s+(?:сч[её]т|расч[её]тн)|расч[её]тно-?кассов|(?<![а-яё])рко(?![а-яё])|(?<![а-яё])дбо(?![а-яё])|за ведение|^консультационн|(?<![а-яё])пен[яию](?![а-яё])|(?<!удерж[а-яё.]*\s)(?<![а-яё])штраф(?![а-яё])/i]],
  // "Перечисление по договору / по счёту" — это оплата по договору (выручка), а не перевод;
  // переводы — личные средства, депозит, остаток при закрытии счёта и т. п.
  ["transfers",  [/перевод|перечисл(?!ение\s+(?:денежных\s+средств\s+)?по\s+(?:договору|сч[её]ту))|транзит|возврат займа|предостав.*зай|(?<![а-яё])за[её]м(?![а-яё])|(?<![а-яё])займ|(?<!дебет\s)(?<![а-яё])кредит|собственн.*счет|между сво|погашен.*займ|выдача займа|внутрибанк|межбанк/i]],
  ["goods",      [/оплат|за товар|за цвет|за оказанн|за услуг|по договору|по счету|аванс|поставк|аренд|за интернет|по акту|за работу|за\s+работ|за\s+выполнени|монт[а-яё]?ж|по\s+дс(?![а-яё])|комплекс[а-яё]*\s+работ|снабжен|за продукци|за материал|сч[её]т\s*№/i]],
];

// Порядок отображения категорий в структуре.
const ORDER = ["ekvairing", "goods", "transfers", "cash", "salary", "taxes", "bank", "other"];

function categorizeOp(op) {
  const purpose = (op.purpose || "").toLowerCase();
  if (!purpose.trim()) return CATEGORIES.other.id;
  for (const [id, patterns] of RULES) {
    if (patterns.some((re) => re.test(purpose))) return id;
  }
  return CATEGORIES.other.id;
}

/**
 * Строит структуру операций по категориям.
 * @param {object[]} ops - разобранные проводки
 * @returns {{byCategory: object[], creditByCategory: object[], debitByCategory: object[], opsById: object}}
 */
function categorize(ops) {
  // поступления и расходы по категориям
  const agg = {};
  for (const [id, c] of Object.entries(CATEGORIES)) agg[id] = { ops: 0, credit: 0, debit: 0 };

  const withCat = ops.map((o) => ({ ...o, category: categorizeOp(o) }));
  for (const o of withCat) {
    const a = agg[o.category];
    a.ops++;
    if (o.direction === "credit") a.credit = RUBS(a.credit + o.amount);
    else a.debit = RUBS(a.debit + o.amount);
  }

  const totalOps = ops.length || 1;
  const totalCredit = ops.filter((o) => o.direction === "credit").reduce((s, o) => s + o.amount, 0) || 1;
  const totalDebit = ops.filter((o) => o.direction === "debit").reduce((s, o) => s + o.amount, 0) || 1;

  const byCategory = ORDER.map((id) => {
    const a = agg[id];
    return {
      id,
      label: CATEGORIES[id].label,
      color: CATEGORIES[id].color,
      ops: a.ops,
      credit: a.credit,
      debit: a.debit,
      net: RUBS(a.credit - a.debit),
      shareOps: (a.ops / totalOps) * 100,
      shareCredit: (a.credit / totalCredit) * 100,
      shareDebit: (a.debit / totalDebit) * 100,
    };
  }).filter((c) => c.ops > 0);

  return {
    byCategory,
    creditByCategory: [...byCategory].sort((a, b) => b.credit - a.credit),
    debitByCategory: [...byCategory].sort((a, b) => b.debit - a.debit),
    opsById: withCat,
    categories: CATEGORIES,
  };
}

function RUBS(n) {
  return Math.round(n * 100) / 100;
}

module.exports = { categorize, categorizeOp, CATEGORIES };
};
defs["analysis/report.cjs"] = function (module, exports, require) {
"use strict";

// Формирование текстового аналитического заключения по результатам анализа.
// Генерирует связные абзацы: общая характеристика, структура поступлений и
// расходов, рентабельность потока, риски. Рекомендации не формируются —
// анализ предназначен для проверки и поиска рисков службой безопасности.

function buildConclusion(kpi, structure, opsCount) {
  const money = (n) =>
    new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Math.round(n || 0));
  const pct = (n) => (Number.isFinite(n) ? n.toFixed(1) + "%" : "");

  const paragraphs = [];
  const bullets = [];

  // 1. Общая характеристика
  const period = periodText(kpi.byMonth);
  paragraphs.push(
    `За период ${period} по расчётному счёту прошло ${fmtOps(opsCount || kpi.opsCount)} операций. ` +
      `Совокупный оборот составил ${money(kpi.turnover)} ₽: поступления — ${money(kpi.creditTotal)} ₽ ` +
      `(${kpi.creditOps} оп.), списания — ${money(kpi.debitTotal)} ₽ (${kpi.debitOps} оп.).`
  );

  // 2. Чистый результат
  const net = kpi.netResult;
  const netAbs = money(Math.abs(net));
  if (net >= 0) {
    paragraphs.push(
      `Чистый результат (поступления минус списания) положительный и составляет +${money(net)} ₽. ` +
        `Средства на счёте накапливаются, поток платежей стабильно превышает отток.`
    );
  } else if (net < 0) {
    const over = kpi.creditTotal ? (Math.abs(net) / kpi.creditTotal) * 100 : 0;
    paragraphs.push(
      `Чистый результат отрицательный: списания превысили поступления на ${netAbs} ₽, что составляет ` +
        `${over.toFixed(1)}% от поступлений. Отток средств превышает приток — дефицит покрывается из ` +
        `имеющегося остатка либо иных источников.`
    );
  }

  // 3. Структура поступлений
  const credits = (structure?.creditByCategory || []).filter((c) => c.credit > 0);
  if (credits.length) {
    const topC = credits[0];
    const topShare = (topC.credit / kpi.creditTotal) * 100;
    bullets.push(
      `Основной источник поступлений — «${topC.label}»: ${money(topC.credit)} ₽ (${topShare.toFixed(1)}% приходов).`
    );
    if (credits.length > 1) {
      bullets.push(
        `Также поступали средства по «${credits[1].label}» — ${money(credits[1].credit)} ₽ (${(credits[1].credit / kpi.creditTotal * 100).toFixed(1)}%).`
      );
    }
  }

  // 4. Структура расходов
  const debits = (structure?.debitByCategory || []).filter((c) => c.debit > 0);
  if (debits.length) {
    const topD = debits[0];
    bullets.push(
      `Основная статья расходов — «${topD.label}»: ${money(topD.debit)} ₽ (${(topD.debit / kpi.debitTotal * 100).toFixed(1)}% списаний).`
    );
  }

  // 5. Комиссии банка
  if (kpi.commissions > 0) {
    const commShare = (kpi.commissions / kpi.turnover) * 100;
    bullets.push(
      `Комиссии банка за период составили ${money(kpi.commissions)} ₽ — ${commShare.toFixed(2)}% от оборота.`
    );
  }

  // 6. Налоги
  const taxes = (structure?.byCategory || []).find((c) => c.id === "taxes");
  if (taxes && taxes.debit > 0) {
    bullets.push(
      `На налоги и сборы перечислено ${money(taxes.debit)} ₽ (${(taxes.debit / kpi.debitTotal * 100).toFixed(1)}% списаний).`
    );
  }

  // 7. Зарплата
  const salary = (structure?.byCategory || []).find((c) => c.id === "salary");
  if (salary && salary.debit > 0) {
    bullets.push(
      `Выплаты персоналу (зарплата) — ${money(salary.debit)} ₽ (${(salary.debit / kpi.debitTotal * 100).toFixed(1)}% списаний).`
    );
  }

  // 8. Безналичные vs наличные
  const cash = (structure?.byCategory || []).find((c) => c.id === "cash");
  if (cash && cash.credit > 0) {
    const cashShare = (cash.credit / kpi.creditTotal) * 100;
    if (cashShare > 20) {
      bullets.push(
        `Высокая доля наличных в поступлениях: ${money(cash.credit)} ₽ (${cashShare.toFixed(1)}%). Требует дополнительной проверки источников.`
      );
    }
  }

  return {
    title: "Аналитическое заключение по движению средств",
    period,
    summary: paragraphs.join(" "),
    highlights: bullets,
  };
}

function periodText(byMonth) {
  if (!byMonth || !byMonth.length) return "анализируемый период";
  const key = (s) => { const [mm, yyyy] = s.split(".").map(Number); return yyyy * 100 + mm; };
  const sorted = [...byMonth].sort((a, b) => key(a.month) - key(b.month));
  const first = sorted[0].month;
  const last = sorted[sorted.length - 1].month;
  if (first === last) return first;
  const y1 = first.split(".")[1], y2 = last.split(".")[1];
  return `${first} – ${last}` + (y1 === y2 ? "" : "");
}

function fmtOps(n) {
  return `${n.toLocaleString("ru-RU")}`;
}

module.exports = { buildConclusion };
};
var detection = load('bank-detection.cjs');
var parsers = load('parsers/index.cjs');
var analyzeMod = load('analysis/analyze.cjs');
var owner = load('owner-extract.cjs');
var enc = load('text-encoding.cjs');
var periodMod = load('period-extract.cjs');
global.BA = {
  detect: detection.detect,
  listFormats: detection.listFormats,
  getParser: parsers.getParser,
  parseTxtPlaceholder: parsers.parseTxtPlaceholder,
  analyze: analyzeMod.analyze,
  extractOwner: owner.extractOwner,
  decodeText: enc.decodeText,
  extractPeriodFromText: periodMod.extractPeriodFromText
};
})(typeof window !== 'undefined' ? window : this);