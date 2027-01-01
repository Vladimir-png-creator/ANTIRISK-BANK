import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { detect } = require(repo + '\\server\\bank-detection.cjs');
const { getParser, parseTxtPlaceholder } = require(repo + '\\server\\parsers\\index.cjs');
const { analyze } = require(repo + '\\server\\analysis\\analyze.cjs');
const { categorizeOp } = require(repo + '\\server\\analysis\\categorize.cjs');
const { extractOwner } = require(repo + '\\server\\owner-extract.cjs');
const { decodeText } = require(repo + '\\server\\text-encoding.cjs');
const { extractPeriodFromText } = require(repo + '\\server\\period-extract.cjs');

const rd = (p) => fs.readFileSync(repo + '\\' + p, 'utf8');
const htmlPub = rd('public\\index.html');
const htmlPs = rd('ps-edition\\public\\index.html');
const serverJs = rd('server\\server.cjs');
const serverPs = rd('ps-edition\\server.ps1');
const bundleJs = rd('ps-edition\\tools\\build-bundle.cjs');
const startRoot = rd('start.bat');
const startPs = rd('ps-edition\\start.bat');

const results = [];
function tc(id, title, fn) {
  let ok = false, note = '';
  try {
    const r = fn();
    if (typeof r === 'boolean') ok = r;
    else { ok = !!r.ok; note = r.note || ''; }
  } catch (e) { ok = false; note = 'CRASH ' + e.message; }
  results.push({ id, title, ok, note });
  console.log((ok ? 'OK   ' : 'FAIL ') + id + ' | ' + title + (note ? ' :: ' + note : ''));
}
const T = (cond, note) => ({ ok: !!cond, note: note || '' });

let docSeq = 0;
const op = (o) => Object.assign({
  date: '15.05.2025', direction: 'debit', amount: 1000, counterparty: 'ООО Ромашка',
  counterpartyInn: '7701234567', counterpartyBank: 'ПАО СБЕРБАНК',
  counterpartyAccount: '40702810000000000001', bik: '044525225',
  docNumber: 'D' + (++docSeq), purpose: 'Оплата по договору',
}, o);
const allA = (a) => [...a.anomalies.critical, ...a.anomalies.warning, ...a.anomalies.info];
const hasT = (a, sub) => allA(a).some((x) => (x.text || '').includes(sub));
const noNull = (a) => allA(a).every((x) => !/null/i.test(String(x.text || '') + ' ' + String(x.detail || '')));

// ---------- Детекция TC-01..10 ----------
const detCases = [
  ['TC-01', 'ПАО СБЕРБАНК\nВЫПИСКА ОПЕРАЦИЙ ПО ЛИЦЕВОМУ СЧЕТУ\nСберБизнес. 2', 'sber-business'],
  ['TC-02', 'Банк ВТБ (ПАО)\nВЫПИСКА за период 01.01.2025 - 31.03.2025', 'vtb'],
  ['TC-03', 'Акционерное общество «ТБанк»\nВыписка по счету № 40702810000000000001', 'tbank'],
  ['TC-04', 'АО «АЛЬФА-БАНК»\nВыписка по счету № 40702810000000000001', 'alfa'],
  ['TC-05', 'ООО «Банк Точка»\nВыписка по счету № 40702810000000000001', 'tochka'],
  ['TC-06', 'ООО «ОЗОН БАНК»\nВыписка по счету № 40702810000000000001', 'ozon'],
  ['TC-07', 'ПАО «БАНК УРАЛСИБ»\nВыписка по счету № 40702810000000000001', 'uralsib'],
  ['TC-08', 'АО Банк "Национальный стандарт"\nВыписка по счету № 40702810000000000001', 'nstan'],
  ['TC-09', 'АО «Райффайзенбанк»\nВыписка по счету клиента', 'raiffeisen'],
  ['TC-10', 'ООО «Неведомый Банк»\nВыписка по счету', null],
];
for (const [id, text, exp] of detCases) tc(id, 'детекция: ' + (exp || 'неизвестный банк'), () => {
  const d = detect(text, 'vypiska.pdf');
  return T((d.format || null) === exp, 'format=' + d.format + ' conf=' + d.confidence);
});

// ---------- 1C и прочее TC-11..17 ----------
const ce1cText = [
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Отправитель=ПАО Сбербанк',
  'ДатаНачала=01.03.2025', 'ДатаКонца=31.03.2025', 'РасчСчет=40702810000000000001',
  'СекцияРасчСчет', 'НачальныйОстаток=1000.00', 'КонечныйОстаток=2000.00', 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', 'Номер=15', 'Дата=12.03.2025', 'Сумма=150000.00',
  'ПлательщикСчет=40702810000000000001', 'Плательщик=ООО Ромашка', 'ПлательщикИНН=7701234567', 'ПлательщикБИК=044525225',
  'ПолучательСчет=40702810900000000002', 'Получатель=ООО Поставщик', 'ПолучательИНН=7709876543', 'ПолучательБИК=044525226',
  'НазначениеПлатежа=Оплата по договору поставки №5', 'КонецДокумента',
  'СекцияДокумент=Платежное поручение', 'Номер=16', 'Дата=13.03.2025', 'Сумма=250000.00',
  'ПлательщикСчет=40702810900000000002', 'Плательщик=ООО Покупатель', 'ПлательщикИНН=7705555555',
  'ПолучательСчет=40702810000000000001', 'Получатель=ООО Ромашка', 'ПолучательИНН=7701234567',
  'НазначениеПлатежа=Оплата по договору поставки №7', 'КонецДокумента',
].join('\n');

let ce1cParsed = null;
tc('TC-11', 'TXT 1CClientBankExchange: детекция и парсинг', () => {
  const d = detect(ce1cText, '1c.txt');
  ce1cParsed = getParser('ce-1c').parse([ce1cText], {});
  return T(d.format === 'ce-1c' && ce1cParsed.ops.length >= 1, 'format=' + d.format + ' ops=' + ce1cParsed.ops.length);
});
tc('TC-12', 'TXT свободный текст с «СБЕРБАНК» → text-1c (оставлено по решению пользователя)', () => {
  const d = detect('ПАО СБЕРБАНК\nВыписка по счету\nСБЕРБАНК', 'free.txt');
  const ph = parseTxtPlaceholder('');
  return T(d.format === 'text-1c' && !!ph.error, 'format=' + d.format + ' error=' + String(ph.error).slice(0, 60));
});
tc('TC-13', '1C-содержимое с расширением .pdf → format=null', () => {
  const d = detect(ce1cText, 'vypiska.pdf');
  return T((d.format || null) === null, 'format=' + d.format);
});
tc('TC-14', 'Файл без расширения: 1C определяется по содержимому', () => {
  const d = detect(ce1cText, 'vypiska');
  return T(d.format === 'ce-1c', 'format=' + d.format);
});
tc('TC-15', '1C: 2 документа — направления, контрагенты, реквизиты, владелец', () => {
  const r = ce1cParsed || getParser('ce-1c').parse([ce1cText], {});
  const ops = r.ops || [];
  const o1 = ops.find((o) => o.amount === 150000);
  const o2 = ops.find((o) => o.amount === 250000);
  const h = r.header || {};
  const ok = ops.length === 2 && o1 && o2 && o1.direction === 'debit' && o2.direction === 'credit'
    && /Поставщик/.test(o1.counterparty || '') && o1.counterpartyInn === '7709876543'
    && /Ромашка/.test(h.clientName || '') && h.clientInn === '7701234567';
  return T(ok, JSON.stringify({ n: ops.length, d1: o1 && o1.direction, cp1: o1 && o1.counterparty, inn1: o1 && o1.counterpartyInn, cn: h.clientName, ci: h.clientInn }));
});
tc('TC-16', 'Кодировка CP1251 без BOM', () => {
  const bytes = Buffer.from([0x31, 0x43, 0x43, 0x6c, 0x69, 0x65, 0x6e, 0x74, 0x42, 0x61, 0x6e, 0x6b, 0x45, 0x78, 0x63, 0x68, 0x61, 0x6e, 0x67, 0x65, 0x0d, 0x0a, 0xcd, 0xe0, 0xe7, 0xed, 0xe0, 0xf7, 0xe5, 0xed, 0xe8, 0xe5, 0x3d, 0xc7, 0xe5, 0xec]);
  const d = decodeText(bytes);
  return T(d.encoding === 'windows-1251' && /Назначение/.test(d.text), 'enc=' + d.encoding + ' text=' + JSON.stringify(d.text.slice(0, 30)));
});
tc('TC-17', 'Кодировка UTF-8', () => {
  const d = decodeText(Buffer.from('1CClientBankExchange\nНазначение=Оплата по договору', 'utf8'));
  return T(d.encoding === 'utf-8', 'enc=' + d.encoding);
});

// ---------- TC-18..19 ----------
tc('TC-18', 'Контрольные суммы не сходятся → warning о целостности', () => {
  const page = [
    'АО «АЛЬФА-БАНК»', 'Выписка по счету № 40702810000000000001',
    'Обороты по дебету: 100 000,00 Обороты по кредиту: 900 000,00',
    '10.03.2025 15 250 000,00 ООО Поставщик', 'ИНН: 7709876543', 'Счёт: 40702810900000000002', 'БИК: 044525226', 'Банк: АО Альфа',
    'Оплата по договору поставки №5', 'Платежное поручение',
    '11.03.2025 16 300 000,00 ООО Покупатель', 'ИНН: 7701111111', 'Счёт: 40702810900000000003', 'БИК: 044525226', 'Банк: АО Альфа',
    'Поступление по договору №7', 'Платежное поручение',
  ].join('\n');
  const r = getParser('alfa').parse([page], {});
  const w = (r.warnings || []).join(' ');
  return T((r.ops || []).length === 2 && w.length > 0 && /расхождение|Контрольные суммы/.test(w), 'ops=' + (r.ops || []).length + ' warn=' + w.slice(0, 90));
});
tc('TC-19', 'Формат распознан, операций нет: 0 операций + сообщение в UI', () => {
  const none = getParser('sber-business').parse(['ПАО СБЕРБАНК\nВЫПИСКА ОПЕРАЦИЙ ПО ЛИЦЕВОМУ СЧЕТУ\nнет проводок'], {});
  const ui = htmlPub.includes('операций не найдено') && htmlPs.includes('операций не найдено');
  return T((none.ops || []).length === 0 && ui, 'ops=' + (none.ops || []).length + ' ui=' + ui);
});

// ---------- TC-20..24 владелец ----------
const ownerTests = [
  ['TC-20', 'Точка: без слова «Клиент»', () => {
    const s = 'Клиент Индивидуальный предприниматель Иванов Иван Иванович\nИНН 682902598090';
    const o = extractOwner(s, s, '40702810000000000001');
    return T(/^Индивидуальный предприниматель Иванов Иван Иванович$/.test(o.name || '') && o.inn === '682902598090', JSON.stringify(o));
  }],
  ['TC-21', 'Райффайзен: КИО не должен попадать в ИНН', () => {
    const o = extractOwner('Клиент / Client: ООО Ромашка ИНН / INN, КИО/KIO: 463000445981', '', '40702810000000000001');
    return T(!o.inn, JSON.stringify(o));
  }],
  ['TC-22', 'Райффайзен: ИНН указан', () => {
    const o = extractOwner('Клиент / Client: ООО Ромашка ИНН / INN: 7701234567, КИО/KIO: 463000445981', '', '40702810000000000001');
    return T(o.inn === '7701234567', JSON.stringify(o));
  }],
  ['TC-23', 'ВТБ: имя из шапки, ИНН из тела', () => {
    const o = extractOwner('Владелец счета: Индивидуальный предприниматель Овсянников Пётр', 'Владелец счета: Индивидуальный предприниматель Овсянников Пётр\nПлательщик Овсянников Пётр ИНН 770123456789', '40702810000000000001');
    return T(/Овсянников/.test(o.name || '') && o.inn === '770123456789', JSON.stringify(o));
  }],
  ['TC-24', 'Альфа: ООО "Деметра", ИНН 3661071655', () => {
    const o = extractOwner('ООО "Деметра", ИНН 3661071655\nВыписка', 'ООО "Деметра", ИНН 3661071655', '40702810000000000001');
    return T(/Деметра/.test(o.name || '') && o.inn === '3661071655', JSON.stringify(o));
  }],
];
for (const [id, title, fn] of ownerTests) tc(id, title, fn);

// ---------- TC-25..37 категоризация ----------
const catCases = [
  ['TC-25', 'Оплата по договору поставки', 'Оплата по договору поставки товара', ['goods']],
  ['TC-26', 'Комиссия банка', 'Комиссия за РКО', ['bank']],
  ['TC-27', 'Оплата услуг', 'Оплата за услуги связи', ['goods']],
  ['TC-28', 'Налоговый платёж через УФК', 'Платеж УФК по г. Москве, КБК 18210101011011000110', ['taxes']],
  ['TC-29', 'Абонентская плата за ДБО', 'Абонентская плата за ДБО', ['bank']],
  ['TC-30', '«сборка» ≠ налоги', 'Оплата за сборку мебели по договору', ['goods']],
  ['TC-31', '«аналог» ≠ налоги', 'Оплата за аналог прибора по счету', ['goods']],
  ['TC-32', 'Взнос наличными = наличные', 'Взнос наличными на расчетный счет по объявлению 1-Н', ['cash']],
  ['TC-33', '«обслуживание» ≠ банк', 'Оплата за обслуживание холодильного оборудования', ['goods']],
  ['TC-34', 'Выдача займа = переводы', 'Договор займа №5 (выдача средств)', ['transfers']],
  ['TC-35', 'Погашение кредита = переводы', 'Погашение кредита по договору №123', ['transfers']],
  ['TC-36', 'Страховые взносы = налоги', 'Страховые взносы в СФР', ['taxes']],
  ['TC-37', 'Возврат покупателю не выручка', 'Возврат денежных средств покупателю', ['other', 'transfers']],
];
for (const [id, title, purpose, exp] of catCases) tc(id, 'категоризация: ' + title, () => {
  const got = categorizeOp({ purpose });
  return T(exp.includes(got), 'got=' + got + ' want=' + exp.join('/'));
});

// ---------- TC-38..44 транзит ----------
function transitCase(amount, day, expect) {
  const c = op({ direction: 'credit', amount: 1000000, date: '10.03.2025', counterparty: 'ООО Транзит', counterpartyInn: '7710000011' });
  const d = op({ direction: 'debit', amount, date: day, counterparty: 'ООО Транзит', counterpartyInn: '7710000011' });
  const a = analyze([c, d], '40702810000000000001', {});
  const hit = hasT(a, 'Транзит');
  return T(hit === expect, 'hit=' + hit);
}
tc('TC-38', 'Транзит: точное совпадение (1 день)', () => transitCase(950000, '11.03.2025', true));
tc('TC-39', 'Транзит: граница окна 3 дня', () => transitCase(950000, '13.03.2025', true));
tc('TC-40', 'Транзит: 4 дня — не срабатывает', () => transitCase(950000, '14.03.2025', false));
tc('TC-41', 'Транзит: доля 69% — не срабатывает', () => transitCase(690000, '11.03.2025', false));
tc('TC-42', 'Транзит: доля 70% — срабатывает', () => transitCase(700000, '11.03.2025', true));
tc('TC-43', 'Транзит: доля 110% — срабатывает', () => transitCase(1100000, '11.03.2025', true));
tc('TC-44', 'Транзит: доля 115% — не срабатывает', () => transitCase(1150000, '11.03.2025', false));
tc('TC-45', 'Транзит без контрагента — не срабатывает', () => {
  const a = analyze([
    op({ direction: 'credit', amount: 1000000, counterparty: null, counterpartyInn: null, purpose: 'Поступление средств' }),
    op({ direction: 'debit', amount: 950000, counterparty: null, counterpartyInn: null, purpose: 'Перевод на собственный счёт' }),
  ], '40702810000000000001', {});
  return T(!hasT(a, 'Транзит'), 'texts=' + allA(a).map((x) => x.text).join('; '));
});

// ---------- TC-46..52 дробление ----------
const drob = (ops) => analyze(ops, '40702810000000000001', {});
tc('TC-46', 'Дробление: 3×450 000 одному в один день', () => {
  const a = drob([op({ amount: 450000 }), op({ amount: 450000 }), op({ amount: 450000 })]);
  return T(hasT(a, 'Дробление'), hasT(a, 'Дробление') + ' risk=' + a.risk.level + ' ' + a.risk.score);
});
tc('TC-47', 'Дробление: 2×399 999 — не срабатывает', () => {
  const a = drob([op({ amount: 399999 }), op({ amount: 399999 })]);
  return T(!hasT(a, 'Дробление'));
});
tc('TC-48', 'Дробление: 2×400 000 — срабатывает', () => {
  const a = drob([op({ amount: 400000 }), op({ amount: 400000 })]);
  return T(hasT(a, 'Дробление'));
});
tc('TC-49', 'Дробление: 2×600 000 — не срабатывает', () => {
  const a = drob([op({ amount: 600000 }), op({ amount: 600000 })]);
  return T(!hasT(a, 'Дробление'));
});
tc('TC-50', 'Дробление: разным получателям — не срабатывает', () => {
  const a = drob([op({ amount: 450000, counterparty: 'ООО Первый', counterpartyInn: '7700000001' }), op({ amount: 450000, counterparty: 'ООО Второй', counterpartyInn: '7700000002' })]);
  return T(!hasT(a, 'Дробление'));
});
tc('TC-51', 'Дробление: одному, но в разные дни — не срабатывает', () => {
  const a = drob([op({ amount: 450000, date: '10.03.2025' }), op({ amount: 450000, date: '12.03.2025' })]);
  return T(!hasT(a, 'Дробление'));
});
tc('TC-52', 'Дробление без контрагента — не срабатывает, нет «null»', () => {
  const a = drob([op({ amount: 450000, counterparty: null, counterpartyInn: null, purpose: 'Перевод на свой счёт' }), op({ amount: 480000, counterparty: null, counterpartyInn: null, purpose: 'Перевод на свой счёт' })]);
  return T(!hasT(a, 'Дробление') && noNull(a), 'noNull=' + noNull(a) + ' texts=' + allA(a).map((x) => x.text).join('; '));
});

// ---------- TC-53..75 признаки ----------
tc('TC-53', 'Займы без возврата', () => {
  const a = analyze([op({ amount: 500000, purpose: 'Выдача займа по договору №3' })], '40702810000000000001', {});
  return T(hasT(a, 'Займы без возврата'));
});
tc('TC-54', 'Займы с возвратами → «Займовые операции», не падает', () => {
  const ops = [];
  for (let i = 0; i < 3; i++) ops.push(op({ amount: 100000, purpose: 'Выдача займа по договору №' + i }));
  for (let i = 0; i < 3; i++) ops.push(op({ direction: 'credit', amount: 100000, purpose: 'Возврат займа по договору №' + i }));
  const a = analyze(ops, '40702810000000000001', {});
  return T(hasT(a, 'Займовые операции') && !hasT(a, 'Займы без возврата'), 'score=' + a.risk.score + ' ' + a.risk.level);
});
tc('TC-55', 'Круглые суммы: 500 000 — срабатывает', () => {
  const a = analyze([op({ amount: 500000 })], '40702810000000000001', {});
  return T(hasT(a, 'Круглые суммы'));
});
tc('TC-56', 'Круглые суммы: 50 000 — не срабатывает', () => {
  const a = analyze([op({ amount: 50000 })], '40702810000000000001', {});
  return T(!hasT(a, 'Круглые суммы'));
});
tc('TC-57', 'Нетипичная сумма у контрагента', () => {
  const ops = [];
  for (let i = 0; i < 10; i++) ops.push(op({ amount: 10000 }));
  ops.push(op({ amount: 500000 }));
  const a = analyze(ops, '40702810000000000001', {});
  return T(hasT(a, 'Нетипичная сумма у контрагента'));
});
tc('TC-58', 'Околонулевой чистый поток', () => {
  const a = analyze([op({ direction: 'credit', amount: 1000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' }), op({ direction: 'debit', amount: 995000, counterparty: 'ООО Поставщик', counterpartyInn: '7700000200' })], '40702810000000000001', {});
  return T(hasT(a, 'Околонулевой чистый поток'));
});
tc('TC-59', 'Платежи за третьих лиц: «за третьих лиц» — срабатывает', () => {
  const a = analyze([op({ amount: 300000, purpose: 'Оплата за третьих лиц по письму №5' }), op({ direction: 'credit', amount: 2000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' })], '40702810000000000001', {});
  return T(hasT(a, 'Платежи за третьих лиц'));
});
for (const [id, title, purpose] of [
  ['TC-60', '«по поручению» не третьи лица', 'Оплата по счету №5 по поручению директора'],
  ['TC-61', '«по письму» не третьи лица', 'Оплата по письму №7 от 01.03.2025'],
  ['TC-62', 'Комиссия за перевод по поручению — не третьи лица', 'Комиссия за перевод по поручению клиента'],
]) tc(id, title, () => {
  const a = analyze([op({ amount: 300000, purpose }), op({ direction: 'credit', amount: 2000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' })], '40702810000000000001', {});
  return T(!hasT(a, 'Платежи за третьих лиц'), allA(a).map((x) => x.text).join('; '));
});
tc('TC-63', 'Платежи за третьих лиц: «за третье лицо» — срабатывает', () => {
  const a = analyze([op({ amount: 300000, purpose: 'Оплата за третье лицо по договору №2' }), op({ direction: 'credit', amount: 2000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' })], '40702810000000000001', {});
  return T(hasT(a, 'Платежи за третьих лиц'));
});
tc('TC-64', 'Разовые контрагенты с крупной суммой', () => {
  const a = analyze([op({ amount: 200000, counterparty: 'ООО Новый', counterpartyInn: '7700000300' }), op({ direction: 'credit', amount: 2000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' })], '40702810000000000001', {});
  return T(hasT(a, 'Разовые контрагенты с крупной суммой'), allA(a).map((x) => x.text).join('; '));
});
tc('TC-65', 'Операции в выходные: суббота 01.03.2025', () => {
  const a = analyze([op({ date: '01.03.2025' })], '40702810000000000001', {});
  return T(hasT(a, 'Операции в выходные'));
});
tc('TC-66', 'Операции в выходные: воскресенье 02.03.2025', () => {
  const a = analyze([op({ date: '02.03.2025' })], '40702810000000000001', {});
  return T(hasT(a, 'Операции в выходные'));
});
tc('TC-67', 'Нерабочий праздник 01.05.2025', () => {
  const a = analyze([op({ date: '01.05.2025' })], '40702810000000000001', {});
  return T(hasT(a, 'Операции в выходные'));
});
tc('TC-68', 'Нерабочий праздник 09.05.2025', () => {
  const a = analyze([op({ date: '09.05.2025' })], '40702810000000000001', {});
  return T(hasT(a, 'Операции в выходные'));
});
tc('TC-69', 'Концентрация потока (90% прихода от одного)', () => {
  const a = analyze([
    op({ direction: 'credit', amount: 900000, counterparty: 'ООО Крупный', counterpartyInn: '7700000400' }),
    op({ direction: 'credit', amount: 100000, counterparty: 'ООО Мелкий', counterpartyInn: '7700000500' }),
  ], '40702810000000000001', {});
  return T(hasT(a, 'Концентрация потока'));
});
tc('TC-70', 'Высокая доля наличных (>20%)', () => {
  const a = analyze([
    op({ direction: 'credit', amount: 900000, counterparty: 'Иванов Иван', counterpartyInn: null, purpose: 'Взнос наличными на расчетный счет по объявлению 1-Н' }),
    op({ direction: 'credit', amount: 100000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100', purpose: 'Оплата по договору поставки' }),
  ], '40702810000000000001', {});
  const sh = a.kpi.cashShareInCleaned;
  return T(hasT(a, 'Высокая доля наличных') && sh >= 20, 'cashShare=' + sh + ' cleaned=' + a.kpi.cleanedRevenue);
});
tc('TC-71', 'Следы имущества (активы)', () => {
  const a = analyze([op({ amount: 3000, purpose: 'Госпошлина за регистрацию транспортного средства' })], '40702810000000000001', {});
  return T(hasT(a, 'Следы имущества'), allA(a).map((x) => x.text).join('; '));
});
tc('TC-72', 'Несоответствие назначения профилю', () => {
  const a = analyze([
    op({ direction: 'credit', amount: 1000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100', purpose: 'Оплата по договору поставки' }),
    op({ direction: 'debit', amount: 500000, counterparty: 'ООО Свой', counterpartyInn: '7700000600', purpose: 'Перевод на свой счет' }),
  ], '40702810000000000001', {});
  return T(hasT(a, 'Несоответствие назначения профилю'), allA(a).map((x) => x.text).join('; '));
});
tc('TC-73', 'Дубли операций', () => {
  const a = analyze([op({ amount: 10000, docNumber: 'SAME' }), op({ amount: 10000, docNumber: 'SAME' })], '40702810000000000001', {});
  return T(hasT(a, 'Дубли операций в выписке'));
});
tc('TC-74', 'Дубли: 10 платежей разными № документов — не дубли', () => {
  const ops = [];
  for (let i = 0; i < 10; i++) ops.push(op({ amount: 10000, docNumber: 'K' + i }));
  const a = analyze(ops, '40702810000000000001', {});
  return T(!hasT(a, 'Дубли операций в выписке'));
});
tc('TC-75', 'Признаки-заготовки (stub) не влияют на балл', () => {
  const a = analyze([op({ amount: 5000 })], '40702810000000000001', {});
  const stubTexts = (a.anomalies.stub || []).map((x) => x.text);
  const activeTexts = allA(a).map((x) => x.text);
  const inFactors = (a.risk.factors || []).some((f) => stubTexts.includes(f.text));
  return T(stubTexts.length === 6 && !stubTexts.some((t) => activeTexts.includes(t)) && !inFactors, 'stub=' + stubTexts.length + ' inFactors=' + inFactors);
});

// ---------- TC-76..80 скоринг / отчёт ----------
tc('TC-76', 'Пустая выписка: балл 0 «Низкий» + сообщение в UI', () => {
  const a = analyze([], '', {});
  const ui = htmlPub.includes('операций не найдено') && htmlPs.includes('операций не найдено');
  return T(a.risk.score === 0 && a.risk.level === 'Низкий' && ui, 'score=' + a.risk.score + ' level=' + a.risk.level + ' ui=' + ui);
});
tc('TC-77', 'Один критический признак (модель 2.3.0: вероятностная)', () => {
  const a = analyze([op({ amount: 300000, purpose: 'Оплата за третьих лиц по письму №1' }), op({ direction: 'credit', amount: 2000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' })], '40702810000000000001', {});
  const hit = hasT(a, 'Платежи за третьих лиц');
  return T(hit && a.risk.score > 0, 'hit=' + hit + ' score=' + a.risk.score + ' level=' + a.risk.level + ' (порог «Высокий»=45; в матрице 2.2.0 — ≥40)');
});
tc('TC-78', 'Нормировка на масштаб: 3 операции, две критические', () => {
  const a = analyze([
    op({ amount: 450000, purpose: 'Оплата за третьих лиц по письму №1' }),
    op({ amount: 450000, purpose: 'Оплата по договору' }),
    op({ direction: 'credit', amount: 2000000, counterparty: 'ООО Покупатель', counterpartyInn: '7700000100' }),
  ], '40702810000000000001', {});
  return T(a.risk.level !== 'Высокий', 'score=' + a.risk.score + ' level=' + a.risk.level + ' | ' + allA(a).map((x) => x.text).join('; '));
});
tc('TC-79', 'Счётчики riskCounts считаются и показываются', () => {
  const a = analyze([op({ amount: 500000, purpose: 'Выдача займа по договору №3' })], '40702810000000000001', {});
  const c = a.risk.counts || {};
  const okCounts = typeof c.critical === 'number' && c.critical === a.anomalies.critical.length && c.high === a.anomalies.warning.length;
  const ui = htmlPub.includes('Сработавших признаков') && htmlPs.includes('Сработавших признаков');
  return T(okCounts && ui, JSON.stringify(c) + ' ui=' + ui);
});
tc('TC-80', 'Доли в топе контрагентов: 20×500 000, топ-10', () => {
  const ops = [];
  for (let i = 0; i < 20; i++) ops.push(op({ direction: 'credit', amount: 500000, counterparty: 'ООО Контрагент ' + i, counterpartyInn: '7700000' + String(100 + i) }));
  const a = analyze(ops, '40702810000000000001', {});
  const top = a.topCredit || [];
  const sh = top.reduce((s, x) => s + (x.sharePct || 0), 0);
  const first = top[0] ? top[0].sharePct : null;
  return T(top.length === 10 && first != null && Math.abs(first - 5) < 0.01 && Math.abs(sh - 50) < 0.5, 'top=' + top.length + ' first=' + first + ' sum=' + sh.toFixed(1));
});

// ---------- TC-81..88 UI / сервер / сборка (статические) ----------
tc('TC-81', 'В отчёте видно банк, формат, имя файла', () => {
  const ok1 = ["parts.push('Банк: '", "parts.push('Формат: '", "parts.push('Файл: '"].every((s) => htmlPub.includes(s));
  const ok2 = ["parts.push('Банк: '", "parts.push('Формат: '", "parts.push('Файл: '"].every((s) => htmlPs.includes(s));
  return T(ok1 && ok2, 'pub=' + ok1 + ' ps=' + ok2);
});
tc('TC-82', 'Период выписки из шапки', () => {
  const p = extractPeriodFromText('Выписка по счету с 01.01.2026 по 30.06.2026');
  const srv = serverJs.includes('extractPeriodFromText(rawText)'); // Node-версия: период на сервере
  const uiPs = htmlPs.includes('extractPeriodFromText'); // PS-версия: период в браузере
  return T(p === '01.01.2026 – 30.06.2026' && srv && uiPs, 'period=' + p + ' srv=' + srv + ' ps=' + uiPs);
});
tc('TC-83', 'Кнопка «Новая проверка» (статическая проверка)', () => {
  const ok = htmlPub.includes('Новая проверка') && htmlPs.includes('Новая проверка');
  return T(ok, 'кнопка есть в обоих index.html; функциональная проверка — в браузерном этапе');
});
tc('TC-84', 'POST /shutdown с чужой страницы отклоняется (Origin)', () => {
  const nodeOk = serverJs.includes('isSameOrigin') && /sendJson\(res,\s*403/.test(serverJs);
  const psOk = serverPs.includes('Test-SameOriginRequest') && /403/.test(serverPs);
  return T(nodeOk && psOk, 'node=' + nodeOk + ' ps=' + psOk);
});
tc('TC-85', 'OCR > 80 страниц: понятная ошибка с лимитом', () => {
  const psOk = serverPs.includes('PageCount -gt 80') && /422/.test(serverPs);
  const nodeOk = /Слишком много страниц/.test(serverJs);
  return T(psOk && nodeOk, 'PS=' + psOk + ' Node=' + nodeOk + (nodeOk ? '' : ' — в Node-сервере (server.cjs) лимит 80 стр. не найден'));
});
tc('TC-86', 'Ограничение размера тела запроса', () => {
  const nodeOk = serverJs.includes('413') && serverJs.includes('maxBody');
  const psOk = serverPs.includes('413') && serverPs.includes('maxBody');
  return T(nodeOk && psOk, 'node=' + nodeOk + ' ps=' + psOk);
});
tc('TC-87', 'Пересборка бандла из архива (резервный путь serverDir)', () => {
  const fallback = bundleJs.includes('path.join(psRoot, "server")');
  return T(fallback, 'fallback=' + fallback);
});
tc('TC-88', 'Запуск при занятом порту: автоподбор порта и переиспользование сервера', () => {
  const nodeBatOk = startRoot.includes('server.port') && startRoot.includes('for /f') && startRoot.includes('curl.exe -f');
  const psBatOk = startPs.includes('server.port') && startPs.includes('for /f') && startPs.includes('curl.exe -f');
  const nodeSrvOk = serverJs.includes('EADDRINUSE') && serverJs.includes('EACCES') && serverJs.includes('server.port');
  const psSrvOk = serverPs.includes('$BasePort + 19') && serverPs.includes('ExclusiveAddressUse') && serverPs.includes('server.port');
  return T(nodeBatOk && psBatOk && nodeSrvOk && psSrvOk,
    'node.bat=' + nodeBatOk + ' ps.bat=' + psBatOk + ' server.cjs=' + nodeSrvOk + ' server.ps1=' + psSrvOk);
});

// ---------- Итог ----------
const okN = results.filter((r) => r.ok).length;
const fail = results.filter((r) => !r.ok);
console.log('\n===== ИТОГ: OK ' + okN + ' / ' + results.length + '; FAIL ' + fail.length + ' =====');
for (const f of fail) console.log('FAIL ' + f.id + ' ' + f.title + (f.note ? ' :: ' + f.note : ''));
const missing = [];
for (let i = 1; i <= 88; i++) { const id = 'TC-' + String(i).padStart(2, '0'); if (!results.some((r) => r.id === id)) missing.push(id); }
console.log('не покрыто: ' + (missing.length ? missing.join(', ') : 'нет'));
process.exit(0);
