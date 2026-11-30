// Testes da matemática financeira: IOF, Price, CET e quitação antecipada.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("../src/credito/financeiro");

const base = { liberadoCentavos: 100000, taxaMensal: 3.99, parcelas: 12, hojeIso: "2026-11-29" };

test("datas: mês seguinte respeita o fim do mês", () => {
  assert.equal(f.somarMeses("2026-01-31", 1), "2026-02-28");
  assert.equal(f.somarMeses("2026-11-29", 12), "2027-11-29");
  assert.equal(f.diasEntre("2026-11-29", "2026-12-29"), 30);
});

test("Price: amortizações somam o financiado e o saldo termina em zero", () => {
  const cr = f.cronogramaPrice(102157, 3.99, 12, "2026-11-29");
  assert.equal(cr.reduce((s, l) => s + l.amortizacao, 0), 102157);
  assert.equal(cr.at(-1).saldo, 0);
  assert.ok(cr[0].juros > cr[11].juros); // juros caem a cada parcela
});

test("IOF de pessoa física: 0,0082% ao dia + 0,38%, financiado", () => {
  const sim = f.simularCompleto({ ...base, tipoPessoa: "PF" });
  assert.equal(sim.iof, 2157); // R$ 21,57 em R$ 1.000 por 12 meses
  assert.equal(sim.financiado, sim.liberado + sim.iof);
  const pj = f.simularCompleto({ ...base, tipoPessoa: "PJ" });
  assert.ok(pj.iof < sim.iof); // empresa paga metade da alíquota diária
});

test("IOF diário tem teto de 365 dias", () => {
  const longo = f.simularCompleto({ ...base, parcelas: 48, tipoPessoa: "PF" });
  // No máximo 0,0082% x 365 dias (≈3%) + 0,38% sobre o financiado.
  assert.ok(longo.iof <= Math.ceil(longo.financiado * (0.000082 * 365 + 0.0038)));
});

test("CET é maior que a taxa de juros (inclui o IOF) e taxa anual é a equivalente", () => {
  const sim = f.simularCompleto({ ...base, tipoPessoa: "PF" });
  assert.ok(sim.cetMensal > sim.taxaMensal);
  assert.equal(sim.taxaAnual, 59.92); // (1,0399)^12 - 1
  assert.ok(sim.cetAnual > sim.taxaAnual);
});

test("limite pela parcela: a parcela do maior valor cabe na margem, 1 centavo a mais não cabe", () => {
  const args = { parcelaMaxima: 90000, taxaMensal: 2.29, parcelas: 48, tipoPessoa: "PF", hojeIso: "2026-11-29" };
  const valor = f.maiorValorPelaParcela(args);
  assert.ok(f.simularCompleto({ liberadoCentavos: valor, taxaMensal: 2.29, parcelas: 48, tipoPessoa: "PF", hojeIso: args.hojeIso }).parcela <= 90000);
  assert.ok(f.simularCompleto({ liberadoCentavos: valor + 100, taxaMensal: 2.29, parcelas: 48, tipoPessoa: "PF", hojeIso: args.hojeIso }).parcela > 90000);
});

test("carência: 1ª parcela vence depois e os juros do período entram no saldo", () => {
  const sem = f.simularCompleto({ ...base, tipoPessoa: "PJ" });
  const com = f.simularCompleto({ ...base, tipoPessoa: "PJ", carencia: 2 });
  assert.equal(com.primeiroVencimento, "2027-02-28"); // 29/11 + 3 meses (fevereiro não tem dia 29)
  assert.ok(com.parcela > sem.parcela);
  assert.equal(com.cronograma.at(-1).saldo, 0);
  assert.ok(com.cetMensal > sem.taxaMensal);
});

test("quitação antecipada: desconta os juros futuros; atrasada paga multa e mora", () => {
  const sim = f.simularCompleto({ ...base, tipoPessoa: "PF" });
  const parcelas = sim.cronograma.map((l) => ({ id: l.numero, valor: l.parcela, vencimento: l.vencimento }));
  const hoje = f.saldoParaQuitar({ parcelas, taxaMensal: 3.99, hojeIso: "2026-11-29" });
  assert.ok(hoje.desconto > 0);
  assert.ok(hoje.total < sim.total);
  assert.ok(Math.abs(hoje.total - sim.financiado) < sim.financiado * 0.01); // quitar no dia ≈ o financiado

  const atrasada = f.saldoParaQuitar({
    parcelas: [{ id: 1, valor: 10000, vencimento: "2026-10-30" }], taxaMensal: 3.99, hojeIso: "2026-11-29",
  });
  assert.deepEqual([atrasada.itens[0].multa, atrasada.itens[0].juros, atrasada.desconto], [200, 100, 0]);
});
