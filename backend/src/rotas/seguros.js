// Rotas de seguros (todas já passaram pelo gateway e têm req.usuario).
//
//   GET  /api/seguros                  vitrine (o que posso contratar, a partir de quanto) + meus seguros
//   POST /api/seguros/simular          { product, plan, coverage, ... } -> preço, IOF, coberturas, carência, franquia
//   POST /api/seguros/contratar        o mesmo + { acceptTerms: true, password } (1ª mensalidade sai na hora)
//   GET  /api/seguros/:id              detalhe: coberturas, pagamentos, avisos de sinistro
//   POST /api/seguros/:id/apolice      HTML da apólice (o app vira PDF)
//   POST /api/seguros/:id/sinistro     { event, date (DD-MM-AAAA), description, amount? } acionar o seguro
//   POST /api/seguros/:id/cancelar     { password } (até 7 dias: devolve tudo)
//
// O preço NUNCA vem do app: simular e contratar recalculam tudo pelas regras do servidor.

"use strict";

const { Router } = require("express");
const seguros = require("../servicos/seguros");
const apoliceDocumento = require("../servicos/apoliceDocumento");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await seguros.listar(req.usuario));
});

rotas.post("/simular", async (req, res) => {
  res.json(await seguros.simular(req.body, req.usuario));
});

rotas.post("/contratar", async (req, res) => {
  res.status(201).json(await seguros.contratar(req.body, req.usuario));
});

rotas.get("/:id", async (req, res) => {
  res.json({ policy: await seguros.detalhe(req.params.id, req.usuario) });
});

rotas.post("/:id/apolice", async (req, res) => {
  res.json(await apoliceDocumento.documento(req.params.id, req.usuario));
});

rotas.post("/:id/sinistro", async (req, res) => {
  res.status(201).json(await seguros.abrirSinistro(req.params.id, req.body, req.usuario));
});

rotas.post("/:id/cancelar", async (req, res) => {
  res.json(await seguros.cancelar(req.params.id, req.body, req.usuario));
});

module.exports = rotas;
