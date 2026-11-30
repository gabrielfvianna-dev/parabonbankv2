// Testes do cartão: dígito de Luhn, número gerado, CVV, validade, nome impresso e regras do pedido.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../src/utils/cartao");
const { lerPedido } = require("../src/servicos/cartoes");

test("Luhn confere números conhecidos", () => {
  assert.equal(c.luhnValido("4111111111111111"), true); // cartão de teste famoso
  assert.equal(c.luhnValido("4111111111111112"), false);
  assert.equal(c.digitoLuhn("411111111111111"), "1");
});

test("número gerado tem 16 dígitos, o BIN do Parabon e passa no Luhn", () => {
  const bytes = Buffer.from([0, 1, 2, 251, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const numero = c.montarNumero(bytes);
  assert.equal(numero.length, 16);
  assert.ok(numero.startsWith(c.BIN_PARABON));
  assert.equal(numero.slice(6, 15), "012345678"); // o 251 foi descartado
  assert.ok(c.luhnValido(numero));
  assert.equal(c.montarNumero(Buffer.from([255, 255, 1])), null); // bytes insuficientes
});

test("CVV tem sempre 3 dígitos e validade sai MM/AA", () => {
  assert.equal(c.cvvDoHmac("00000007ffff"), "007");
  assert.equal(c.cvvDoHmac("ffffffff"), String(0xffffffff % 1000));
  assert.equal(c.validade("2026-11-29", 5), "11/31");
  assert.equal(c.formatarNumero("9993001234567890"), "9993 0012 3456 7890");
});

test("nome impresso: maiúsculo, sem acento, cabe no cartão", () => {
  assert.equal(c.nomeImpresso("Ana Júlia Conceição"), "ANA JULIA CONCEICAO");
  assert.equal(c.nomeImpresso("Maria Aparecida dos Santos Albuquerque Pereira"), "MARIA A D S A PEREIRA");
});

// Análise de mentira para testar só o pedido (na vida real ela vem do cálculo do banco).
const analisePF = { tipoPessoa: "PF", porTipo: { VIRTUAL: 500000, VIRTUAL_24H: 100000 } };
const analisePJ = { tipoPessoa: "PJ", porTipo: { VIRTUAL: 2000000, VIRTUAL_24H: 1000000, CORPORATIVO: 2000000 } };

test("pedido: pessoa física não cria corporativo e o limite não passa do que o banco calculou", () => {
  assert.throws(() => lerPedido({ type: "CORPORATE", limit: 100, password: "x" }, analisePF), /corporativo/i);
  assert.throws(() => lerPedido({ type: "VIRTUAL", limit: 5000.01, password: "x" }, analisePF), /máximo/);
  assert.equal(lerPedido({ type: "VIRTUAL", limit: "5000", password: "x" }, analisePF).centavos, 500000);
  assert.throws(() => lerPedido({ type: "CORPORATE", limit: 100, holderName: "Jo", holderDocument: "123", password: "x" }, analisePJ), /CPF/);
  const ok = lerPedido({ type: "CORPORATE", limit: 2000, holderName: "João Silva", holderDocument: "529.982.247-25", password: "x" }, analisePJ);
  assert.deepEqual(ok.titular, { nome: "João Silva", cpf: "52998224725" });
  assert.equal(ok.tipo, "CORPORATIVO");
});
