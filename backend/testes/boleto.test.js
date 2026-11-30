// Testes do boleto FEBRABAN: dígitos verificadores, fator de vencimento e leitura do código.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const b = require("../src/utils/boleto");

test("módulo 10 e módulo 11 (exemplos conhecidos)", () => {
  assert.equal(b.modulo10("001900000"), 9); // campo 1 de um boleto do Banco do Brasil
  // Código de barras real 00193.3737... do Banco do Brasil: o DV geral (5ª posição) é 3.
  assert.equal(b.modulo11("0019373700000001000500940144816060680935031"), 3);
});

test("fator de vencimento recomeçou em 1000 no dia 22/02/2025", () => {
  assert.equal(b.fatorDeVencimento("2025-02-22"), "1000");
  assert.equal(b.fatorDeVencimento("2025-02-23"), "1001");
  assert.equal(b.dataDoFator("1000"), "2025-02-22");
});

test("gera 44 e 47 dígitos e lê de volta valor e vencimento", () => {
  const { codigoBarras, linhaDigitavel } = b.gerar({
    centavos: 12050, vencimentoIso: "2026-12-10", campoLivre: "1234567890123456789012345",
  });
  assert.match(codigoBarras, /^999\d{41}$/);
  assert.match(linhaDigitavel, /^\d{47}$/);

  for (const entrada of [linhaDigitavel, b.formatarLinha(linhaDigitavel), codigoBarras]) {
    const lido = b.lerCodigo(entrada);
    assert.equal(lido.codigoBarras, codigoBarras);
    assert.equal(lido.centavos, 12050);
    assert.equal(lido.vencimentoIso, "2026-12-10");
  }
});

test("erro de digitação é pego pelos dígitos verificadores", () => {
  const { linhaDigitavel } = b.gerar({ centavos: 5000, vencimentoIso: "2026-12-31", campoLivre: "0000000000000000000000042" });
  const trocado = linhaDigitavel.slice(0, 12) + ((Number(linhaDigitavel[12]) + 1) % 10) + linhaDigitavel.slice(13);
  assert.match(b.lerCodigo(trocado).erro, /digitação/);
  // Mudar o valor (campo 5) quebra o DV geral: ninguém "edita" o valor do boleto.
  const valorMudado = linhaDigitavel.slice(0, 46) + ((Number(linhaDigitavel[46]) + 1) % 10);
  assert.match(b.lerCodigo(valorMudado).erro, /digitação/);
  assert.match(b.lerCodigo("123").erro, /47/);
});

test("código de barras ITF: 44 dígitos viram 405 unidades, com início e fim certos", () => {
  const itf = require("../src/utils/codigoBarras");
  const lista = itf.larguras("9".repeat(44));
  assert.equal(lista.reduce((a, b) => a + b, 0), 405);
  assert.deepEqual(lista.slice(0, 4), [1, 1, 1, 1]);
  assert.deepEqual(lista.slice(-3), [3, 1, 1]);
  assert.match(itf.svg("12345678901234567890123456789012345678901234"), /^<svg[^>]+><rect/);
  assert.throws(() => itf.larguras("123"));
});

test("documento: escapa texto e mascara CPF", () => {
  const { escapar, mascararCpf } = require("../src/servicos/boletoDocumento");
  assert.equal(escapar('<script>"x"</script>'), "&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
  assert.equal(mascararCpf("52998224725"), "***.982.247-**");
});

test("formata a linha como no papel", () => {
  const linha = "99990123456789012345678901234567890123456789012";
  assert.equal(b.formatarLinha(linha), "99990.12345 67890.123456 78901.234567 8 90123456789012");
});
