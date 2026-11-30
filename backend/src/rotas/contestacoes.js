// Rotas de contexto (etiqueta + anotação) e contestação das saídas.
//
//   POST /api/contestacoes/contexto          { kind: TRANSACTION | PURCHASE, id, tag, note }  salva (ou apaga, se vier vazio)
//   GET  /api/contestacoes/opcoes?kind=&id=  pode contestar? motivos, prazo, valor máximo e em quantos dias respondemos
//   POST /api/contestacoes                   { kind, id, reason, description, amount?, password }  abre a contestação
//   GET  /api/contestacoes                   minhas contestações (com protocolo e situação)
//   GET  /api/contestacoes/:id               uma contestação
//   POST /api/contestacoes/:id/cancelar      desiste (só em análise; o crédito provisório volta para a fatura)

"use strict";

const { Router } = require("express");
const contestacoes = require("../servicos/contestacoes");

const rotas = Router();

rotas.post("/contexto", async (req, res) => {
  res.json(await contestacoes.salvarContexto(req.body, req.usuario));
});

rotas.get("/opcoes", async (req, res) => {
  res.json(await contestacoes.opcoes(req.query, req.usuario));
});

rotas.get("/", async (req, res) => {
  res.json(await contestacoes.listar(req.usuario));
});

rotas.post("/", async (req, res) => {
  res.status(201).json(await contestacoes.abrir(req.body, req.usuario));
});

rotas.get("/:id", async (req, res) => {
  res.json({ dispute: await contestacoes.detalhe(req.params.id, req.usuario) });
});

rotas.post("/:id/cancelar", async (req, res) => {
  res.json(await contestacoes.cancelar(req.params.id, req.usuario));
});

module.exports = rotas;
