// Testes das regras de contestação (prazos e motivos) e do contexto (etiqueta + anotação).

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("../src/contestacao/regras");

test("Pix enviado: MED até 80 dias; Pix recebido não se contesta", () => {
  assert.equal(r.elegibilidade({ tipo: "PIX_ENVIADO", data: "2026-10-01", saida: true }, "2026-11-29").pode, true);
  assert.match(r.elegibilidade({ tipo: "PIX_ENVIADO", data: "2026-09-01", saida: true }, "2026-11-29").motivo, /80 dias/);
  assert.equal(r.elegibilidade({ tipo: "PIX_RECEBIDO", data: "2026-11-20", saida: false }, "2026-11-29").pode, false);
});

test("compra no cartão: 90 dias; boleto de parcela e pagamento de fatura não entram", () => {
  const e = r.elegibilidade({ tipo: "COMPRA_CARTAO", data: "2026-11-01", saida: true }, "2026-11-29");
  assert.equal(e.tipo, "COMPRA_CARTAO");
  assert.equal(e.ate, "2027-01-30");
  assert.match(r.elegibilidade({ tipo: "PAGAMENTO", data: "2026-11-20", saida: true, deParcela: true }, "2026-11-29").motivo, /empréstimo/);
  assert.equal(r.elegibilidade({ tipo: "FATURA_PAGAMENTO", data: "2026-11-20", saida: true }, "2026-11-29").pode, false);
});

test("pedido: motivo do tipo, relato com detalhe e valor até o da movimentação", () => {
  const base = { tipo: "COMPRA_CARTAO", motivo: "NAO_RECONHECO", relato: "Não fiz essa compra, estava em casa.", valorCentavos: 8990, maximoCentavos: 8990 };
  const ok = r.validarPedido(base);
  assert.equal(ok.infoMotivo.bloqueiaCartao, true);
  assert.equal(ok.infoMotivo.provisorio, true);
  assert.ok(r.validarPedido({ ...base, motivo: "GOLPE" }).erros.reason); // golpe é motivo de Pix
  assert.ok(r.validarPedido({ ...base, relato: "não fui eu" }).erros.description);
  assert.ok(r.validarPedido({ ...base, valorCentavos: 9000 }).erros.amount);
});

test("prazo de resposta: Pix 7 dias, cartão 30 dias", () => {
  assert.equal(r.prazoResposta("PIX", "2026-11-29"), "2026-12-06");
  assert.equal(r.prazoResposta("COMPRA_CARTAO", "2026-11-29"), "2026-12-29");
});

test("contexto: etiqueta da lista e nota de até 140 letras", () => {
  assert.deepEqual(r.validarContexto({ etiqueta: "FAMILIA", nota: "  Presente   da mãe " }), { etiqueta: "FAMILIA", nota: "Presente da mãe" });
  assert.deepEqual(r.validarContexto({ etiqueta: "", nota: "" }), { etiqueta: null, nota: null });
  assert.ok(r.validarContexto({ etiqueta: "XYZ" }).erros.tag);
  assert.ok(r.validarContexto({ nota: "a".repeat(141) }).erros.note);
});
