// Testes das regras de seguro: preço de cada produto, IOF, limites, sinistro e indenização.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("../src/seguros/regras");

const pessoa = { tipoPessoa: "PF", nascimento: "1990-06-15", hoje: "2026-11-29" }; // 36 anos
const empresa = { tipoPessoa: "PJ", nascimento: "2015-01-10", hoje: "2026-11-29" };

test("vida: R$ 100 mil aos 36 anos = R$ 14,00 + IOF de 0,38%", () => {
  const c = r.cotar("VIDA", { coverage: 100000, plan: "BASICO" }, pessoa);
  assert.equal(c.premioLiquido, 1400);
  assert.equal(c.iof, 5); // 14,00 x 0,38% = 0,0532
  assert.equal(c.premioTotal, 1405);
  const completo = r.cotar("VIDA", { coverage: 100000, plan: "COMPLETO" }, pessoa);
  assert.equal(completo.premioLiquido, 1820); // +30% pela invalidez por acidente
});

test("vida: prêmio mínimo, idade limite e beneficiários somando 100%", () => {
  assert.equal(r.cotar("VIDA", { coverage: 20000, plan: "BASICO" }, pessoa).premioLiquido, 990);
  assert.ok(r.cotar("VIDA", { coverage: 20000, plan: "BASICO" }, { ...pessoa, nascimento: "1950-01-01" }).erros.product);
  const errado = r.cotar("VIDA", { coverage: 50000, plan: "BASICO", beneficiaries: [{ name: "Maria Silva", percent: 60 }] }, pessoa);
  assert.match(errado.erros.beneficiaries, /60%/);
  const certo = r.cotar("VIDA", {
    coverage: 50000, plan: "BASICO",
    beneficiaries: [{ name: "Maria Silva", percent: 60 }, { name: "João Silva", percent: 40 }],
  }, pessoa);
  assert.equal(certo.detalhes.beneficiarios.length, 2);
});

test("celular: 0,9% do aparelho + IOF de 7,38%, IMEI com Luhn", () => {
  const c = r.cotar("CELULAR", { deviceValue: 3000, deviceModel: "Galaxy S23", imei: "490154203237518", plan: "BASICO" }, pessoa);
  assert.equal(c.premioLiquido, 2700);
  assert.equal(c.iof, 199); // 27,00 x 7,38% = 1,9926
  assert.equal(c.franquia, 60000); // 20% de R$ 3.000
  assert.ok(r.cotar("CELULAR", { deviceValue: 3000, deviceModel: "X", imei: "490154203237519", plan: "BASICO" }, pessoa).erros.imei);
  assert.ok(r.cotar("CELULAR", { deviceValue: 3000, deviceModel: "Moto", imei: "490154203237518", plan: "BASICO" }, empresa).erros.product);
});

test("cartão e Pix: tabela por faixa, diferente para pessoa e empresa", () => {
  assert.equal(r.cotar("CARTAO_PIX", { coverage: 5000 }, pessoa).premioLiquido, 1190);
  assert.equal(r.cotar("CARTAO_PIX", { coverage: 20000 }, empresa).premioLiquido, 3490);
  assert.ok(r.cotar("CARTAO_PIX", { coverage: 20000 }, pessoa).erros.coverage);
});

test("empresa: incêndio sempre entra; taxa anual / 12", () => {
  const endereco = { zipCode: "01001-000", street: "Praça da Sé", number: "10", city: "São Paulo", state: "sp" };
  const so = r.cotar("EMPRESA", { coverage: 100000, address: endereco }, empresa);
  assert.deepEqual(so.detalhes.coberturas, ["INCENDIO"]);
  assert.equal(so.premioLiquido, 2990); // 100 mil x 0,12% / 12 = R$ 10 -> mínimo R$ 29,90
  const tudo = r.cotar("EMPRESA", {
    coverage: 500000, address: endereco, coverages: ["ROUBO", "DANOS_ELETRICOS", "RESPONSABILIDADE_CIVIL"],
  }, empresa);
  assert.equal(tudo.premioLiquido, 22917); // 500 mil x 0,55% / 12 = 229,166...
  assert.ok(r.cotar("EMPRESA", { coverage: 100000, address: { ...endereco, state: "XX" } }, empresa).erros.state);
});

test("sinistro: carência da quebra, data e indenização com franquia", () => {
  const apolice = { produto: "CELULAR", plano: "COMPLETO", capital: 300000, inicio: "2026-11-20", coberturas: [] };
  const cedo = r.validarSinistro(apolice, { event: "QUEBRA", date: "25-11-2026", description: "Caiu no chão e quebrou a tela" }, "2026-11-29");
  assert.match(cedo.erros.date, /carência/);
  const roubo = r.validarSinistro(apolice, { event: "ROUBO", date: "25-11-2026", description: "Roubado na rua, fiz B.O." }, "2026-11-29");
  assert.equal(roubo.evento, "ROUBO");
  assert.equal(r.indenizacao(apolice, roubo), 240000); // R$ 3.000 - 20%
  const pix = { produto: "CARTAO_PIX", plano: "UNICO", capital: 500000, inicio: "2026-11-01", coberturas: [] };
  assert.ok(r.validarSinistro(pix, { event: "COACAO", date: "10-11-2026", description: "Sequestro relâmpago, fiz Pix" }, "2026-11-29").erros.amount);
  const loja = { produto: "EMPRESA", plano: "PERSONALIZADO", capital: 10000000, inicio: "2026-01-01", coberturas: ["INCENDIO"] };
  assert.ok(r.validarSinistro(loja, { event: "ROUBO", date: "10-11-2026", description: "Levaram o caixa", amount: 500 }, "2026-11-29").erros.event);
  assert.equal(r.indenizacao(loja, { valor: 500000 }), 400000); // 5.000 - 1.000 (mínimo)
});
