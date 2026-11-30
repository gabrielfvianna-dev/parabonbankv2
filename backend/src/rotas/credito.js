// Rotas de crédito (todas já passaram pelo gateway e têm req.usuario).
//
//   GET  /api/credito/limite                       meu limite e por quê (score, renda, tempo de casa, pagamentos)
//   POST /api/credito/simular                      { type: PERSONAL | PAYROLL, amount, installments }
//                                                  -> IOF, valor financiado, parcela, taxa a.m./a.a., CET, cronograma
//   POST /api/credito/contratar                    o mesmo + { acceptTerms: true, password }. Tudo é recalculado aqui.
//   GET  /api/credito/emprestimos                  meus empréstimos e parcelas
//   POST /api/credito/parcelas/:id/pagar           pagar parcela do empréstimo pessoal { password }
//   GET  /api/credito/emprestimos/:id/quitacao     quanto custa quitar hoje (com desconto dos juros futuros)
//   POST /api/credito/emprestimos/:id/quitar       quitação antecipada { password }
//   POST /api/credito/emprestimos/:id/desistir     arrependimento em até 7 dias { password }
//   POST /api/credito/emprestimos/:id/contrato     contrato (CCB) em HTML, para o app gerar o PDF

"use strict";

const { Router } = require("express");
const credito = require("../servicos/credito");
const contratoDocumento = require("../servicos/contratoDocumento");

const rotas = Router();

rotas.get("/limite", async (req, res) => {
  res.json(await credito.limite(req.usuario));
});

rotas.post("/simular", async (req, res) => {
  res.json(await credito.simular(req.body, req.usuario));
});

rotas.post("/contratar", async (req, res) => {
  res.status(201).json(await credito.contratar(req.body, req.usuario));
});

rotas.get("/emprestimos", async (req, res) => {
  res.json(await credito.listar(req.usuario));
});

rotas.post("/parcelas/:id/pagar", async (req, res) => {
  res.json(await credito.pagarParcela(req.params.id, req.body, req.usuario));
});

rotas.get("/emprestimos/:id/quitacao", async (req, res) => {
  res.json(await credito.simularQuitacao(req.params.id, req.usuario));
});

rotas.post("/emprestimos/:id/quitar", async (req, res) => {
  res.json(await credito.quitar(req.params.id, req.body, req.usuario));
});

rotas.post("/emprestimos/:id/desistir", async (req, res) => {
  res.json(await credito.desistir(req.params.id, req.body, req.usuario));
});

rotas.post("/emprestimos/:id/contrato", async (req, res) => {
  res.json(await contratoDocumento.documento(req.params.id, req.usuario));
});

module.exports = rotas;
