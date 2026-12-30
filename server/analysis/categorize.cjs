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