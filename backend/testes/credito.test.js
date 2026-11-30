// Testes das regras de crédito: score, 30% da renda, Price e consignado.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("../src/credito/regras");
const { vencimentoValido, gerarCodigo } = require("../src/servicos/boletos");

const semHistorico = { emDia: 0, atrasadasPagas: 0, emAtraso: 0 };
const perfilBase = {
  tipoPessoa: "PF",
  rendaCentavos: 500000, // R$ 5.000
  salarioCentavos: 0,
  empregadorId: null,
  mesesDeCasa: 24,
  historico: { emDia: 10, atrasadasPagas: 0, emAtraso: 0 },
  parcelasAtivas: { total: 0, consignado: 0 },
  consignadoEmAtraso: 0,
};

test("Price: parcela e o caminho de volta batem", () => {
  const parcela = r.parcelaPrice(100000, 3.99, 12); // R$ 1.000 a 3,99% em 12x
  assert.equal(parcela, 10650); // R$ 106,50
  const valor = r.valorPorParcela(parcela, 3.99, 12);
  assert.ok(Math.abs(valor - 100000) <= 12, `voltou ${valor}`);
});

test("score: quem paga em dia, tem renda e tempo de casa vai para a faixa A", () => {
  const score = r.calcularScore(perfilBase);
  assert.equal(score, 1000);
  assert.equal(r.faixaDoScore(score), "A");
});

test("score: atraso em aberto derruba bastante", () => {
  const bom = r.calcularScore(perfilBase);
  const ruim = r.calcularScore({ ...perfilBase, historico: { emDia: 10, atrasadasPagas: 0, emAtraso: 2 } });
  assert.equal(bom - ruim, 300);
});

test("pessoal: parcela nunca passa de 30% da renda", () => {
  const ofertas = r.calcularOfertas(perfilBase);
  assert.ok(ofertas.pessoal.disponivel);
  assert.equal(ofertas.pessoal.parcelaMaxima, 150000); // 30% de R$ 5.000
  const sim = r.simular(ofertas.pessoal, ofertas.pessoal.limite, 24);
  assert.ok(!sim.erro, sim.erro);
  assert.ok(sim.parcela <= 150000);
  // O mesmo valor em poucas parcelas estoura os 30% e é recusado.
  assert.match(r.simular(ofertas.pessoal, ofertas.pessoal.limite, 2).erro, /30%/);
});

test("pessoal: parcelas atuais descontam da margem", () => {
  const ocupado = { ...perfilBase, parcelasAtivas: { total: 150000, consignado: 0 } };
  const ofertas = r.calcularOfertas(ocupado);
  assert.equal(ofertas.pessoal.disponivel, false);
  assert.match(ofertas.pessoal.motivo, /30%/);
});

test("pessoal: sem entradas na conta não há limite; atraso também bloqueia", () => {
  assert.match(r.calcularOfertas({ ...perfilBase, rendaCentavos: 0 }).pessoal.motivo, /entrando/);
  const atrasado = { ...perfilBase, historico: { emDia: 1, atrasadasPagas: 0, emAtraso: 1 } };
  assert.match(r.calcularOfertas(atrasado).pessoal.motivo, /atraso/);
});

test("pessoal: conta nova tem teto de 1 renda", () => {
  const nova = r.calcularOfertas({ ...perfilBase, mesesDeCasa: 1, historico: semHistorico });
  assert.ok(nova.pessoal.limite <= 500000);
});

test("consignado: precisa de salário pago por empresa", () => {
  assert.equal(r.calcularOfertas(perfilBase).consignado.disponivel, false);
  const clt = r.calcularOfertas({ ...perfilBase, salarioCentavos: 300000, empregadorId: 7 });
  assert.ok(clt.consignado.disponivel);
  assert.equal(clt.consignado.parcelaMaxima, 90000); // 30% de R$ 3.000
  assert.ok(clt.consignado.taxaMensal < clt.pessoal.taxaMensal); // consignado é mais barato
  assert.equal(r.calcularOfertas({ ...perfilBase, tipoPessoa: "PJ", salarioCentavos: 300000, empregadorId: 7 })
    .consignado.disponivel, false);
});

const empresaBase = {
  tipoPessoa: "PJ",
  faturamentoCentavos: 1000000, // R$ 10 mil por mês
  mesesComFaturamento: 6,
  mesesDeEmpresa: 190,
  mesesDeCasa: 0,
  historico: { emDia: 0, atrasadasPagas: 0, emAtraso: 0 },
  parcelasAtivas: { total: 0, consignado: 0 },
  rendaCentavos: 0, salarioCentavos: 0, empregadorId: null, consignadoEmAtraso: 0,
};

test("capital de giro: empresa com vendas todo mês recebe oferta; pessoa física não", () => {
  const ofertas = r.calcularOfertas(empresaBase);
  assert.ok(ofertas.capitalGiro.disponivel, ofertas.capitalGiro.motivo);
  assert.equal(ofertas.capitalGiro.parcelaMaxima, 300000); // 30% do faturamento
  assert.ok(ofertas.capitalGiro.limite <= 2000000); // conta nova: até 2 faturamentos
  assert.equal(ofertas.pessoal.disponivel, false);
  assert.equal(r.calcularOfertas(perfilBase).capitalGiro.disponivel, false);
});

test("capital de giro: precisa vender em pelo menos 3 dos 6 meses", () => {
  const poucas = r.calcularOfertas({ ...empresaBase, mesesComFaturamento: 2 });
  assert.match(poucas.capitalGiro.motivo, /3 dos últimos 6/);
});

test("capital de giro: carência até 3 meses; a parcela continua dentro dos 30%", () => {
  const oferta = r.calcularOfertas(empresaBase).capitalGiro;
  const sem = r.simular(oferta, 2000000, 24, { tipoPessoa: "PJ" });
  const com = r.simular(oferta, 2000000, 24, { tipoPessoa: "PJ", carencia: 3 });
  assert.ok(!sem.erro && !com.erro, sem.erro || com.erro);
  assert.ok(com.parcela > sem.parcela); // juros da carência entram no saldo
  assert.ok(com.parcela <= 300000);
  assert.match(r.simular(oferta, 2000000, 24, { tipoPessoa: "PJ", carencia: 4 }).erro, /carência/i);
  assert.match(r.simular(r.calcularOfertas(perfilBase).pessoal, 100000, 12, { carencia: 1 }).erro, /carência/i);
});

test("Pronampe: Selic + 6% ao ano, até 72x e 12 meses de carência, só para pequena empresa", () => {
  const ofertas = r.calcularOfertas({ ...empresaBase, selicAnual: 15 });
  const p = ofertas.pronampe;
  assert.ok(p.disponivel, p.motivo);
  assert.equal(p.taxaAnualContratual, 21);
  assert.ok(Math.abs(p.taxaMensal - 1.6012) < 0.001); // (1,21)^(1/12) - 1
  assert.ok(p.limite <= 1000000 * 12 * 0.3); // até 30% do faturamento anual
  assert.ok(p.taxaMensal < ofertas.capitalGiro.taxaMensal || ofertas.capitalGiro.taxaMensal <= 1.69);
  const sim = r.simular(p, 1000000, 60, { tipoPessoa: "PJ", carencia: 12 });
  assert.ok(!sim.erro, sim.erro);
  const grande = r.calcularOfertas({ ...empresaBase, faturamentoCentavos: 50000000 }); // R$ 6 mi/ano
  assert.match(grande.pronampe.motivo, /4,8 milhões/);
});

test("antecipação: desconto pelos dias + IOF, cada boleto vira um débito no vencimento", () => {
  const hoje = r.hoje();
  const mais = (dias) => new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
  const recebiveis = [
    { id: 1, valor: 200000, vencimento: mais(30), pagador: "A" },
    { id: 2, valor: 300000, vencimento: mais(60), pagador: "B" },
  ];
  const oferta = r.calcularOfertas({ ...empresaBase, recebiveis }).antecipacao;
  assert.ok(oferta.disponivel);
  assert.equal(oferta.limite, 500000);
  const sim = r.simularAntecipacao(oferta, [1, 2], { hojeIso: hoje });
  assert.equal(sim.cronograma.length, 2);
  assert.equal(sim.total, 500000);
  assert.equal(sim.liberado, sim.total - sim.desconto - sim.iof);
  assert.ok(sim.desconto > 0 && sim.iof > 0 && sim.cetMensal > sim.taxaMensal);
  assert.match(r.simularAntecipacao(oferta, [99]).erro, /não está disponível/);
  assert.match(r.calcularOfertas(empresaBase).antecipacao.motivo, /Não há boletos/);
});

test("atraso: multa de 2% e juros de 1% ao mês", () => {
  assert.deepEqual(r.encargosDeAtraso(10000, 0), { multa: 0, juros: 0 });
  assert.deepEqual(r.encargosDeAtraso(10000, 30), { multa: 200, juros: 100 });
});

test("cobrança: vencimento só de hoje até 1 ano, data que existe", () => {
  const hoje = new Date();
  const dd = String(hoje.getDate()).padStart(2, "0");
  const mm = String(hoje.getMonth() + 1).padStart(2, "0");
  assert.ok(vencimentoValido(`${dd}-${mm}-${hoje.getFullYear()}`));
  assert.equal(vencimentoValido("31-02-2030"), null);
  assert.equal(vencimentoValido("01-01-2000"), null);
  assert.equal(vencimentoValido(`${dd}-${mm}-${hoje.getFullYear() + 2}`), null);
  assert.match(gerarCodigo(Buffer.alloc(32, 9)), /^BOL[A-Z2-9]{17}$/);
});
