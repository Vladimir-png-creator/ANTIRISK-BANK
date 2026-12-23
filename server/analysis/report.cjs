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