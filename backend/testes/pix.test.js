// Testes das validações do Pix e dos formatos de chave e identificador.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const v = require("../src/validacoes/pix");
const { gerarEndToEnd, uuidDe } = require("../src/servicos/pix");
const { mascararConta } = require("../src/utils/formatadores");

test("CPF: dígitos verificadores", () => {
  assert.ok(v.cpfValido("529.982.247-25"));
  assert.ok(!v.cpfValido("529.982.247-26"));
  assert.ok(!v.cpfValido("111.111.111-11"));
});

test("telefone do cadastro vira +55 com DDD", () => {
  assert.equal(v.telefoneParaChave("11987654321"), "+5511987654321");
  assert.equal(v.telefoneParaChave("(11) 3456-7890"), "+551134567890");
  assert.equal(v.telefoneParaChave("123"), null);
});

test("chave digitada gera as formas certas para buscar", () => {
  assert.deepEqual(v.candidatasDeChave(" Maria@Exemplo.com "), ["maria@exemplo.com"]);
  const cpf = v.candidatasDeChave("529.982.247-25");
  assert.ok(cpf.includes("52998224725"));
  const telefone = v.candidatasDeChave("(11) 98765-4321");
  assert.ok(telefone.includes("+5511987654321"));
  const aleatoria = v.candidatasDeChave("3F2B1C4D-0000-4000-8000-00000000ABCD");
  assert.ok(aleatoria.includes("3f2b1c4d-0000-4000-8000-00000000abcd"));
  assert.deepEqual(v.candidatasDeChave(""), []);
  assert.deepEqual(v.candidatasDeChave("x".repeat(300)), []);
});

test("envio: valida chave, valor, descrição e senha", () => {
  const ok = v.validarEnvio({ key: "a@b.com", amount: "10,50", description: "almoço", password: "x" });
  assert.deepEqual(ok.erros, {});
  assert.equal(ok.centavos, 1050);

  const ruim = v.validarEnvio({ key: "", amount: -1, description: "x".repeat(141), password: "" });
  assert.deepEqual(Object.keys(ruim.erros).sort(), ["amount", "description", "key", "password"]);
});

test("tipo de chave aceita CPF, CNPJ, e-mail, telefone e aleatória", () => {
  assert.equal(v.validarCadastroDeChave({ keyType: "email" }).tipo, "EMAIL");
  assert.equal(v.validarCadastroDeChave({ keyType: "CNPJ" }).tipo, "CNPJ");
  assert.ok(v.validarCadastroDeChave({ keyType: "CHAVE" }).erros);
  assert.ok(v.validarCadastroDeChave({}).erros);
});

test("CNPJ numérico e alfanumérico", () => {
  assert.ok(v.cnpjValido("11.222.333/0001-81"));
  assert.ok(v.cnpjValido("12.ABC.345/01DE-35"));
  assert.ok(v.cnpjValido("12abc34501de35"));
  assert.ok(!v.cnpjValido("11.222.333/0001-82"));
  assert.ok(!v.cnpjValido("00000000000000"));
  assert.ok(v.candidatasDeChave("12.abc.345/01de-35").includes("12ABC34501DE35"));
  assert.ok(v.candidatasDeChave("11.222.333/0001-81").includes("11222333000181"));
});

test("identificador fim a fim tem 32 caracteres no formato do Banco Central", () => {
  const id = gerarEndToEnd(Buffer.alloc(32, 7), "999");
  assert.equal(id.length, 32);
  assert.match(id, /^E00000999\d{12}[A-Z0-9]{11}$/);
});

test("chave aleatória é um UUID versão 4", () => {
  assert.match(uuidDe(Buffer.alloc(32, 255)), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("número da conta de outra pessoa sai mascarado", () => {
  assert.equal(mascararConta("12345678"), "••••5678");
  assert.equal(mascararConta("123"), "123");
});
