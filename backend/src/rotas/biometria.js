// Rotas da biometria facial (rosto no lugar da senha).
//
//   GET  /api/biometria                status: tem rosto cadastrado? bloqueado? último uso
//   POST /api/biometria/cadastrar      { photos: [frente, lado, outro lado], consent: true, password }
//   POST /api/biometria/verificar      { photos: [frente, virado], action } -> { faceToken } (vale 2 min, uma vez)
//   POST /api/biometria/apagar         { password } apaga o rosto (LGPD)
//   POST /api/biometria/lojas          { enabled, limit, password } pagar com o rosto em lojas (maquininha de outra pessoa)
//
// O faceToken vai no campo "password" de qualquer operação (Pix, pagar, cartão, seguros...).

"use strict";

const { Router } = require("express");
const biometria = require("../servicos/biometria");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await biometria.status(req.usuario));
});

rotas.post("/cadastrar", async (req, res) => {
  res.status(201).json(await biometria.cadastrar(req.body, req.usuario));
});

rotas.post("/verificar", async (req, res) => {
  res.json(await biometria.verificar(req.body, req.usuario));
});

rotas.post("/lojas", async (req, res) => {
  res.json(await biometria.configurarLojas(req.body, req.usuario));
});

rotas.post("/apagar", async (req, res) => {
  res.json(await biometria.apagar(req.body, req.usuario));
});

module.exports = rotas;
