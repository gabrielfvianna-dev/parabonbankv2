// Rotas de clientes (todas já passaram pelo gateway e têm req.usuario).
//
//   GET /api/clientes/me   dados do cliente logado e suas contas (tela inicial)

"use strict";

const { Router } = require("express");
const clientes = require("../servicos/clientes");

const rotas = Router();

rotas.get("/me", async (req, res) => {
  res.json(await clientes.eu(req.usuario.clienteId));
});

module.exports = rotas;
