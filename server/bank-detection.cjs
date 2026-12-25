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