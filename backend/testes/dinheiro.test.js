// Testes do dinheiro em centavos: nenhum centavo pode sumir ou aparecer no caminho.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const d = require("../src/utils/dinheiro");

test("texto do banco vira centavos exatos", () => {
  assert.equal(d.textoParaCentavos("123.45"), 12345);
  assert.equal(d.textoParaCentavos("0.10"), 10);
  assert.equal(d.textoParaCentavos("0.1"), 10);
  assert.equal(d.textoParaCentavos("-10.50"), -1050);
  assert.equal(d.textoParaCentavos("1000"), 100000);
});

test("valor do app aceita ponto, vírgula e número", () => {
  assert.equal(d.valorDoAppParaCentavos(50), 5000);
  assert.equal(d.valorDoAppParaCentavos(0.1), 10);
  assert.equal(d.valorDoAppParaCentavos("12,34"), 1234);
  assert.equal(d.valorDoAppParaCentavos("12.3"), 1230);
});

test("valor do app recusa o que não é dinheiro", () => {
  for (const ruim of ["", "abc", "1.234", "-5", "1e3", null, undefined, {}, "12,345", Infinity]) {
    assert.equal(d.valorDoAppParaCentavos(ruim), null, `deveria recusar ${String(ruim)}`);
  }
});

test("centavos voltam para texto e reais sem erro de arredondamento", () => {
  assert.equal(d.centavosParaTexto(12345), "123.45");
  assert.equal(d.centavosParaTexto(5), "0.05");
  assert.equal(d.centavosParaTexto(-1050), "-10.50");
  assert.equal(d.centavosParaReais(30), 0.3); // 0.1 + 0.2 sem virar 0.30000000000000004
});
