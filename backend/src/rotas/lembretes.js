// Rotas de lembretes (o que vence nos próximos dias).
//
//   GET  /api/lembretes?days=7          lista (boletos, parcelas, seguros, fatura e lembretes pessoais) + configurações
//   POST /api/lembretes/config          { windowDays, includeBoletos, includeInvoice, includeInsurance, includePersonal, showOverdue }
//   POST /api/lembretes                 { title, amount?, date (DD-MM-AAAA), repeat: ONCE | MONTHLY } lembrete pessoal
//   POST /api/lembretes/:id/concluir    "já paguei" (no mensal, pula para o próximo mês)
//   POST /api/lembretes/:id/apagar      some do app

"use strict";

const { Router } = require("express");
const lembretes = require("../servicos/lembretes");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await lembretes.proximos(req.usuario, { dias: req.query.days }));
});

rotas.post("/config", async (req, res) => {
  res.json(await lembretes.salvarConfig(req.body, req.usuario));
});

rotas.post("/", async (req, res) => {
  res.status(201).json(await lembretes.criar(req.body, req.usuario));
});

rotas.post("/:id/concluir", async (req, res) => {
  res.json(await lembretes.concluir(req.params.id, req.usuario));
});

rotas.post("/:id/apagar", async (req, res) => {
  res.json(await lembretes.apagar(req.params.id, req.usuario));
});

module.exports = rotas;
