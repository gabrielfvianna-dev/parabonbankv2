// Testes das regras da fatura: fechamento, parcelas, mínimo e rotativo (com o teto da lei).

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("../src/credito/fatura");

test("fatura vence no dia escolhido e fecha 7 dias antes", () => {
  assert.deepEqual(f.datasDaFatura("2026-12", 10), { referencia: "2026-12", vencimento: "2026-12-10", fechamento: "2026-12-03" });
  assert.equal(f.datasDaFatura("2027-03", 5).fechamento, "2027-02-26");
});

test("compra antes do fechamento fica no mês; no dia do fechamento vai para o próximo", () => {
  assert.equal(f.referenciaDaCompra("2026-12-02", 10), "2026-12");
  assert.equal(f.referenciaDaCompra("2026-12-03", 10), "2027-01"); // melhor dia de compra
  assert.equal(f.referenciaDaCompra("2026-11-29", 1), "2027-01"); // fatura de 01/12 fechou em 24/11
});

test("parcelado: centavos que sobram na 1ª, uma parcela por fatura", () => {
  assert.deepEqual(f.dividirEmParcelas(10000, 3), [3334, 3333, 3333]);
  const plano = f.planoDaCompra("2026-11-29", 120000, 3, 10);
  assert.deepEqual(plano.map((p) => p.referencia), ["2026-12", "2027-01", "2027-02"]);
  assert.equal(plano.reduce((s, p) => s + p.valor, 0), 120000);
});

test("pagamento mínimo: 15% com piso de R$ 50", () => {
  assert.equal(f.pagamentoMinimo(100000), 15000);
  assert.equal(f.pagamentoMinimo(20000), 5000);
  assert.equal(f.pagamentoMinimo(3000), 3000);
  assert.equal(f.pagamentoMinimo(0), 0);
});

test("rotativo: juros, IOF e, abaixo do mínimo, multa e mora; teto de 100%", () => {
  const pagouMinimo = f.encargosDoRotativo({ saldo: 100000, pagoNoCiclo: 15000, minimo: 15000 });
  assert.deepEqual(pagouMinimo, { juros: 12500, iof: 626, multa: 0, mora: 0, total: 13126 });
  const naoPagou = f.encargosDoRotativo({ saldo: 100000, pagoNoCiclo: 0, minimo: 15000 });
  assert.equal(naoPagou.multa, 2000);
  assert.equal(naoPagou.mora, 1000);
  // Já cobrou quase 100%: sobra pouco espaço para juros.
  const noTeto = f.encargosDoRotativo({ saldo: 100000, pagoNoCiclo: 0, minimo: 15000, dividaOriginal: 100000, jaCobrado: 99000 });
  assert.ok(noTeto.juros + noTeto.multa + noTeto.mora <= 1000);
});
