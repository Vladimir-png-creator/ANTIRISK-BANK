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