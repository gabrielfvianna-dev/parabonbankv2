// Rotas do extrato completo, do resumo "Para usar / Usado" e dos documentos (PDF).
//
//   GET  /api/extrato?from=DD-MM-AAAA&to=DD-MM-AAAA&direction=IN|OUT&categories=PIX,BOLETO&search=&min=&max=&order=NEWEST|OLDEST
//   GET  /api/extrato/mes?month=AAAA-MM      Para usar (saldo, limite da conta e do cartão) e Usado (gastos por categoria)
//   POST /api/extrato/documento               mesmos filtros no corpo -> HTML do extrato oficial (com código de autenticação)
//   POST /api/extrato/:id/comprovante         HTML do comprovante de uma movimentação

"use strict";

const { Router } = require("express");
const extrato = require("../servicos/extrato");
const documentos = require("../servicos/extratoDocumento");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await extrato.extrato(req.usuario, req.query));
});

rotas.get("/mes", async (req, res) => {
  res.json(await extrato.resumoDoMes(req.usuario, req.query.month));
});

rotas.post("/documento", async (req, res) => {
  res.json(await documentos.documentoExtrato(req.body || {}, req.usuario));
});

rotas.post("/:id/comprovante", async (req, res) => {
  res.json(await documentos.comprovante(req.params.id, req.usuario));
});

module.exports = rotas;
