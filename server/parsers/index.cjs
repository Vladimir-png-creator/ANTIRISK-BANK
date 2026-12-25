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