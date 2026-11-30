// Testes do limite de cartão calculado pelo banco (credito/limiteCartao.js).

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { calcularLimiteCartao } = require("../src/credito/limiteCartao");

// Retrato de uma conta de pessoa (tudo em centavos), com o que mudar em cada teste.
const pessoa = (extra = {}) => ({
  tipoPessoa: "PF", rendaCentavos: 300000, salarioCentavos: 0, mesesDeCasa: 24,
  historico: { emDia: 10, atrasadasPagas: 0, emAtraso: 0 }, parcelasAtivas: { total: 0 }, ...extra,
});

test("renda de R$ 3.000, bom pagador, conta antiga: limite = renda x multiplicador da faixa", () => {
  const r = calcularLimiteCartao(pessoa());
  assert.equal(r.disponivel, true);
  assert.equal(r.faixa, "A"); // score 500 + 200 + 150 + 90 = 940
  assert.equal(r.limiteTotal, 450000); // 3.000 x 1,5
  assert.equal(r.porTipo.VIRTUAL_24H, 100000); // 24 h: no máximo R$ 1 mil
  assert.ok(r.passos.length >= 2);
});

test("conta nova leva metade e as parcelas de empréstimo saem do limite", () => {
  const r = calcularLimiteCartao(pessoa({ mesesDeCasa: 1, parcelasAtivas: { total: 50000 } }));
  // score 500 + 200 + 6 + 90 = 796 -> B (1,2x): 3.600 x 0,5 = 1.800 - 500 = 1.300
  assert.equal(r.faixa, "B");
  assert.equal(r.limiteTotal, 130000);
});

test("sem renda e em dia: limite inicial de R$ 200; com atraso: sem limite", () => {
  const novo = calcularLimiteCartao(pessoa({ rendaCentavos: 0, mesesDeCasa: 0, historico: { emDia: 0, atrasadasPagas: 0, emAtraso: 0 } }));
  assert.equal(novo.limiteTotal, 20000);
  const devendo = calcularLimiteCartao(pessoa({ historico: { emDia: 3, atrasadasPagas: 0, emAtraso: 1 } }));
  assert.equal(devendo.disponivel, false);
  assert.equal(devendo.porTipo.VIRTUAL, 0);
});

test("teto de R$ 50 mil para pessoa e empresa com corporativo até R$ 50 mil por cartão", () => {
  assert.equal(calcularLimiteCartao(pessoa({ rendaCentavos: 10000000 })).limiteTotal, 5000000);
  const empresa = calcularLimiteCartao({
    tipoPessoa: "PJ", faturamentoCentavos: 10000000, mesesComFaturamento: 6, mesesDeEmpresa: 40, mesesDeCasa: 12,
    historico: { emDia: 5, atrasadasPagas: 0, emAtraso: 0 }, parcelasAtivas: { total: 0 },
  });
  assert.equal(empresa.faixa, "A");
  assert.equal(empresa.limiteTotal, 12000000); // R$ 100 mil x 1,2
  assert.equal(empresa.porTipo.CORPORATIVO, 5000000);
  assert.equal(empresa.porTipo.VIRTUAL_24H, 1000000);
});
