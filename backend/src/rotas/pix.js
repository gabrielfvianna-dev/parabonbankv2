// Rotas do Pix (todas já passaram pelo gateway e têm req.usuario).
//
//   GET    /api/pix/chaves             minhas chaves ativas
//   POST   /api/pix/chaves             cadastrar chave { keyType: CPF | EMAIL | TELEFONE | ALEATORIA }
//   DELETE /api/pix/chaves/:id         excluir (desativar) uma chave minha
//   POST   /api/pix/consultar-chave    { key } -> quem vai receber (conta mascarada)
//   POST   /api/pix/enviar             { key, amount, description, password }

"use strict";

const { Router } = require("express");
const pix = require("../servicos/pix");

const rotas = Router();

rotas.get("/chaves", async (req, res) => {
  res.json({ chaves: await pix.listarChaves(req.usuario.clienteId) });
});

rotas.post("/chaves", async (req, res) => {
  res.status(201).json(await pix.cadastrarChave(req.body, req.usuario));
});

rotas.delete("/chaves/:id", async (req, res) => {
  res.json(await pix.excluirChave(req.params.id, req.usuario));
});

rotas.post("/consultar-chave", async (req, res) => {
  res.json(await pix.consultarChave(req.body, req.usuario));
});

rotas.post("/enviar", async (req, res) => {
  res.json(await pix.enviar(req.body, req.usuario));
});

module.exports = rotas;
