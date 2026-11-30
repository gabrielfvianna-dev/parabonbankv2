// Rotas da conta CNPJ acoplada à conta CPF do dono.
//
// Convites e acesso:
//   GET  /api/empresas                              conta CNPJ: donos com acesso | conta CPF: convites e minhas empresas
//   POST /api/empresas/convidar                     { cpf, password } (só conta CNPJ)
//   POST /api/empresas/vinculos/:id/aceitar         { password } (dono)
//   POST /api/empresas/vinculos/:id/recusar         { password } (dono)
//   POST /api/empresas/vinculos/:id/encerrar        { password } (empresa ou dono)
//
// Visão da empresa pelo dono (SOMENTE LEITURA: aqui não existe nenhuma rota que mexe em dinheiro):
//   GET  /api/empresas/:id/resumo                   nome, CNPJ, Para usar/Usado do mês, últimas movimentações, fatura
//   GET  /api/empresas/:id/extrato?...              extrato completo (mesmos filtros do extrato da própria conta)
//   GET  /api/empresas/:id/mes?month=AAAA-MM        Para usar / Usado de um mês
//   POST /api/empresas/:id/extrato/documento        relatório: extrato oficial em PDF (com código de autenticação)

"use strict";

const { Router } = require("express");
const vinculos = require("../servicos/vinculos");
const extrato = require("../servicos/extrato");
const documentos = require("../servicos/extratoDocumento");
const faturas = require("../servicos/faturas");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await vinculos.painel(req.usuario));
});

rotas.post("/convidar", async (req, res) => {
  res.status(201).json(await vinculos.convidar(req.body, req.usuario));
});

rotas.post("/vinculos/:id/aceitar", async (req, res) => {
  res.json(await vinculos.responder(req.params.id, true, req.body, req.usuario));
});

rotas.post("/vinculos/:id/recusar", async (req, res) => {
  res.json(await vinculos.responder(req.params.id, false, req.body, req.usuario));
});

rotas.post("/vinculos/:id/encerrar", async (req, res) => {
  res.json(await vinculos.encerrar(req.params.id, req.body, req.usuario));
});

// ---------------------------------------------------------------- somente leitura

rotas.get("/:id/resumo", async (req, res) => {
  const visao = await vinculos.comoEmpresa(req.params.id, req.usuario, "RESUMO");
  const [company, month, recent, invoice] = await Promise.all([
    vinculos.cabecalho(visao),
    extrato.resumoDoMes(visao),
    extrato.extrato(visao, {}),
    // Fatura: se a parte de cartão não existir neste servidor, o resto continua.
    faturas.resumo(visao).catch(() => null),
  ]);
  res.json({
    company,
    month,
    recent: { account: recent.account, period: recent.period, summary: recent.summary, days: recent.days.slice(0, 7) },
    invoice: invoice && { limit: invoice.limit, current: invoice.current, toPay: invoice.toPay, upcomingTotal: invoice.upcomingTotal },
    readOnly: true,
  });
});

rotas.get("/:id/extrato", async (req, res) => {
  const visao = await vinculos.comoEmpresa(req.params.id, req.usuario, "EXTRATO");
  res.json({ ...(await extrato.extrato(visao, req.query)), readOnly: true });
});

rotas.get("/:id/mes", async (req, res) => {
  const visao = await vinculos.comoEmpresa(req.params.id, req.usuario, "MES");
  res.json(await extrato.resumoDoMes(visao, req.query.month));
});

rotas.post("/:id/extrato/documento", async (req, res) => {
  const visao = await vinculos.comoEmpresa(req.params.id, req.usuario, "RELATORIO");
  res.json(await documentos.documentoExtrato(req.body || {}, visao));
});

module.exports = rotas;
