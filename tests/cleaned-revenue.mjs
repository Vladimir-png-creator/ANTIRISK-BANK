// Проверки правил «очищенной выручки» (2.3.6): НДС, возвраты/бонусы покупателям, прочие доходы.
// Запуск: node tests/cleaned-revenue.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ctx = {}; ctx.window = ctx; ctx.TextDecoder = TextDecoder; ctx.TextEncoder = TextEncoder;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(repo, 'ps-edition', 'public', 'js', 'ba-core.js'), 'utf8'), ctx);
const BA = ctx.BA;

const op = (o) => Object.assign({ date: '10.03.2025', direction: 'credit', amount: 0, counterparty: 'ООО Покупатель', counterpartyInn: '7701234567', purpose: 'Оплата по договору поставки' }, o);
let ok = 0, fail = 0;
function check(name, cond, got) {
  if (cond) { ok++; console.log('  OK   ' + name); } else { fail++; console.log('  FAIL ' + name + (got !== undefined ? ' → ' + got : '')); }
}
function cr(ops) { return BA.analyze(ops, '', {}).cleanedRevenue; }

// --- Категоризация: ложные исключения ---
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по договору поставки №5. Без налога (НДС). НДС не облагается' })]);
  check('«Оплата по договору … Без налога (НДС)» — выручка', c.sum === 5000 && c.ops === 1, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 5000, purpose: 'ОПЛАТА ПО СЧЕТУ № 385 ЗА ТРАНСПОРТНЫЕ УСЛУГИ. Платежное поручение стр.18 Дата Номер Дебет Кредит Контрагент' })]);
  check('«…Дебет Кредит…» в хвосте — не перевод', c.sum === 5000, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 1000, purpose: 'Зачисление средств по операциям эквайринга. Мерчант №1. Комиссия 10. Возврат покупки 0.00/0.00' })]);
  check('эквайринг с «Возврат покупки 0.00» — выручка', c.sum === 1000 && c.ops === 1, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 700, purpose: 'Транспортные услуги. Счет №4 от 25.02.2026. Удерж. штраф заказчика за превышение простоя' })]);
  check('«удерж. штраф» в оплате услуг — выручка', c.sum === 700 && c.ops === 1, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 250000, purpose: 'ПЕРЕЧИСЛЕНИЕ ПО ДОГОВОРУ ОТ 13.01.2026 Г. НДС не облагается.' })]);
  check('«ПЕРЕЧИСЛЕНИЕ ПО ДОГОВОРУ…» — выручка', c.sum === 250000 && c.ops === 1, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 25000, purpose: 'ОПЛАТА ПО СЧЕТУ № 16 ОТ 28.02.2026 ПЕРЕЧИСЛЕНИЕ ПО ДОГОВОРУ № ЮЭ-1 ОТ 30.12.25. НДС не облагается.' })]);
  check('«ОПЛАТА ПО СЧЕТУ … ПЕРЕЧИСЛЕНИЕ ПО ДОГОВОРУ…» — выручка', c.sum === 25000 && c.ops === 1, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 50000, purpose: 'Перечисление денежных средств на депозитный счет по договору № 5. НДС не облагается.' })]);
  check('перечисление на депозит по договору — не выручка', c.sum === 0 && c.ops === 0, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 45000, purpose: 'ПЕРЕЧИСЛЕНИЕ ДЕНЕЖНЫХ СРЕДСТВ СОГЛАСНО ПИСЬМА №11 ОТ 15.07.2025 Г. НДС не облагается.' })]);
  check('перечисление средств по письму — не выручка', c.sum === 0 && c.ops === 0, 'sum=' + c.sum);
}

// --- НДС ---
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по договору. В том числе НДС 22 % - 900,00 рублей' })]);
  check('НДС 900 вычтен', c.sum === 4100 && c.vat === 900, 'sum=' + c.sum + ' vat=' + c.vat);
}
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по счету №1. В т.ч. НДС (5%) 238.10' })]);
  check('НДС (5%) 238.10 вычтен', c.sum === 4761.9 && c.vat === 238.1, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 502320, purpose: 'ОПЛАТА ПО СЧ№1 ЗА РАБОТЫ, ВКЛЮЧАЯ НДС 22% - 90582.30 502 320,00' })]);
  check('НДС — первое число после % (90582.30)', c.vat === 90582.3 && Math.round(c.sum) === Math.round(502320 - 90582.3), 'vat=' + c.vat + ' sum=' + c.sum);
}
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по договору. Без налога (НДС)' })]);
  check('«Без налога (НДС)» — НДС 0', c.sum === 5000 && c.vat === 0, 'vat=' + c.vat);
}

// --- Возвраты/бонусы покупателям ---
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по договору. Без налога (НДС)' }), op({ direction: 'debit', amount: 500, purpose: 'Возврат покупателю по договору №5' })]);
  check('возврат покупателю 500 уменьшает выручку', c.sum === 4500 && c.deductionsSum === 500, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по договору. Без налога (НДС)' }), op({ direction: 'debit', amount: 300, purpose: 'Возврат долга по договору №1' })]);
  check('возврат долга не уменьшает выручку', c.sum === 5000 && c.deductionsSum === 0, 'sum=' + c.sum);
}
{
  const c = cr([op({ amount: 5000, purpose: 'Оплата по договору. Без налога (НДС)' }), op({ direction: 'debit', amount: 300, purpose: 'Оплата страховой премии по договору ОСАГО' })]);
  check('страховая премия не уменьшает выручку', c.sum === 5000 && c.deductionsSum === 0, 'sum=' + c.sum);
}

// --- Прочие доходы ---
for (const [name, p] of [['штраф', 'Штраф за нарушение условий договора'], ['проценты', 'Выплата процентов по депозитной сделке №1'], ['субсидия', 'Субсидия на возмещение затрат'], ['дивиденды', 'Выплата дивидендов']]) {
  const c = cr([op({ amount: 700, purpose: p })]);
  check('прочий доход (' + name + ') исключён', c.sum === 0 && c.ops === 0, 'sum=' + c.sum);
}

// --- Авансы ---
{
  const c = cr([op({ amount: 10000, purpose: 'Аванс по договору поставки №5. Без налога (НДС)' })]);
  check('аванс включается в выручку', c.sum === 10000, 'sum=' + c.sum);
}

console.log('\n===== ИТОГ: OK ' + ok + ' / ' + (ok + fail) + '; FAIL ' + fail + ' =====');
process.exit(fail ? 1 : 0);
