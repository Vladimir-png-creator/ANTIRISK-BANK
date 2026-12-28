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