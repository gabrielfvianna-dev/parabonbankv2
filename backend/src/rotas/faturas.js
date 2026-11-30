// Rotas da fatura do cartão de crédito (todas já passaram pelo gateway e têm req.usuario).
//
//   GET  /api/faturas                     resumo: limite (total, usado, disponível), fatura da vez, lista de faturas
//   GET  /api/faturas/:ref                uma fatura (ref = AAAA-MM) com todas as linhas, uma por uma
//   POST /api/faturas/:ref/pagar          { amount, password } paga com o saldo da conta (total, mínimo ou outro valor)
//   POST /api/faturas/vencimento          { dueDay } muda o dia do vencimento (1, 5, 10, 15, 20 ou 25)
//   POST /api/faturas/compras/:id/antecipar   traz as parcelas futuras de uma compra para a fatura atual
// Adiantar uma fatura futura = pagar ela antes: é o mesmo POST /api/faturas/:ref/pagar.

"use strict";

const { Router } = require("express");
const faturas = require("../servicos/faturas");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await faturas.resumo(req.usuario));
});

// Antes de "/:ref", para "vencimento" não ser lido como uma referência.
rotas.post("/vencimento", async (req, res) => {
  res.json(await faturas.definirVencimento(req.body, req.usuario));
});

rotas.post("/compras/:id/antecipar", async (req, res) => {
  res.json(await faturas.anteciparParcelas(req.params.id, req.usuario));
});

rotas.get("/:ref", async (req, res) => {
  res.json(await faturas.detalhe(req.params.ref, req.usuario));
});

rotas.post("/:ref/pagar", async (req, res) => {
  res.json(await faturas.pagar(req.params.ref, req.body, req.usuario));
});

module.exports = rotas;
