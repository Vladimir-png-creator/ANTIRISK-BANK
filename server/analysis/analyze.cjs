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