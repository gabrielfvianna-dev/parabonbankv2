// Rotas de cartões (todas já passaram pelo gateway e têm req.usuario).
//
//   GET  /api/cartoes                    meus cartões + limite calculado pelo banco + quais tipos posso criar
//   GET  /api/cartoes/limite             só o limite calculado, com a conta passo a passo
//   POST /api/cartoes                    criar { type: VIRTUAL | VIRTUAL_24H | CORPORATE, limit, password,
//                                                holderName, holderDocument (só no corporativo) }
//   POST /api/cartoes/:id/dados          { password } -> número completo, validade e CVV
//   POST /api/cartoes/:id/ativar         { password } (funcionário ativa o corporativo que a empresa cadastrou)
//   POST /api/cartoes/:id/limite         { limit } (só a empresa / dona)
//   POST /api/cartoes/:id/bloquear       bloqueia na hora
//   POST /api/cartoes/:id/desbloquear
//   POST /api/cartoes/:id/aproximacao    { enabled: true | false }
//   POST /api/cartoes/:id/cancelar       { password } (não tem volta)

"use strict";

const { Router } = require("express");
const cartoes = require("../servicos/cartoes");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await cartoes.listar(req.usuario));
});

// Antes das rotas com :id, para "limite" não ser lido como um id.
rotas.get("/limite", async (req, res) => {
  res.json(await cartoes.limite(req.usuario));
});

rotas.post("/", async (req, res) => {
  res.status(201).json(await cartoes.criar(req.body, req.usuario));
});

rotas.post("/:id/dados", async (req, res) => {
  res.json(await cartoes.dados(req.params.id, req.body, req.usuario));
});

rotas.post("/:id/ativar", async (req, res) => {
  res.json(await cartoes.ativar(req.params.id, req.body, req.usuario));
});

rotas.post("/:id/limite", async (req, res) => {
  res.json(await cartoes.definirLimite(req.params.id, req.body, req.usuario));
});

rotas.post("/:id/bloquear", async (req, res) => {
  res.json(await cartoes.bloquear(req.params.id, true, req.usuario));
});

rotas.post("/:id/desbloquear", async (req, res) => {
  res.json(await cartoes.bloquear(req.params.id, false, req.usuario));
});

rotas.post("/:id/aproximacao", async (req, res) => {
  res.json(await cartoes.aproximacao(req.params.id, req.body, req.usuario));
});

rotas.post("/:id/cancelar", async (req, res) => {
  res.json(await cartoes.cancelar(req.params.id, req.body, req.usuario));
});

module.exports = rotas;
