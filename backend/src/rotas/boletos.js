// Rotas de boletos (todas já passaram pelo gateway e têm req.usuario).
//
// Cobrar:
//   POST /api/boletos                    emitir { payerDocument (CPF/CNPJ), amount, dueDate (DD-MM-AAAA), description }
//   GET  /api/boletos?role=emitidos      boletos que eu emiti
//   POST /api/boletos/:id/cancelar       cancelar um boleto meu ainda não pago
// Pagar:
//   GET  /api/boletos?role=pagar         boletos emitidos no meu CPF/CNPJ (padrão)
//   POST /api/boletos/consultar          { code } -> beneficiário, valor e vencimento (antes de pagar)
//   POST /api/boletos/pagar              { code, password }
//   POST /api/boletos/documento          { code } -> HTML do boleto, para o app gerar o PDF
//   POST /api/boletos/:id/recusar        recusar um boleto emitido para mim

"use strict";

const { Router } = require("express");
const boletos = require("../servicos/boletos");
const boletoDocumento = require("../servicos/boletoDocumento");

const rotas = Router();

rotas.post("/", async (req, res) => {
  res.status(201).json(await boletos.emitir(req.body, req.usuario));
});

rotas.get("/", async (req, res) => {
  res.json(await boletos.listar(req.query.role === "emitidos" ? "emitidos" : "pagar", req.usuario));
});

rotas.post("/consultar", async (req, res) => {
  res.json(await boletos.consultarBoleto(req.body, req.usuario));
});

// Documento do boleto (HTML no layout bancário) para o app gerar o PDF.
rotas.post("/documento", async (req, res) => {
  res.json(await boletoDocumento.documento(req.body, req.usuario));
});

rotas.post("/pagar", async (req, res) => {
  res.json(await boletos.pagar(req.body, req.usuario));
});

rotas.post("/:id/recusar", async (req, res) => {
  res.json(await boletos.recusar(req.params.id, req.usuario));
});

rotas.post("/:id/cancelar", async (req, res) => {
  res.json(await boletos.cancelar(req.params.id, req.usuario));
});

module.exports = rotas;
