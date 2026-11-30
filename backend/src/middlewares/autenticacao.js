// Proteção de entrada dos módulos.
//
// 1. Só aceita conexões da própria máquina (o gateway roda nela).
// 2. Exige X-Chave-Gateway, comparada em tempo constante: sem ela, ninguém chama os módulos direto.
// 3. Lê a identidade que o gateway já conferiu (X-Cliente-Id, X-Usuario-Id, X-Sessao-Id).
//    O token do app nunca chega aqui; o gateway valida a sessão antes e manda só os ids.

"use strict";

const crypto = require("node:crypto");
const { config } = require("../config");
const { ErroApi } = require("../utils/erros");

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function somenteLocal(req, res, next) {
  if (!LOOPBACK.has(req.socket.remoteAddress)) {
    return res.status(403).json({ message: "Acesso negado." });
  }
  return next();
}

function chaveConfere(recebida) {
  const a = Buffer.from(String(recebida || ""));
  const b = Buffer.from(config.chaveGateway);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function idPositivo(valor) {
  const texto = String(valor || "");
  return /^\d{1,18}$/.test(texto) && Number(texto) > 0 ? Number(texto) : null;
}

function exigirGateway(req, res, next) {
  if (!chaveConfere(req.get("x-chave-gateway"))) {
    return next(new ErroApi(401, "Não autorizado."));
  }
  const clienteId = idPositivo(req.get("x-cliente-id"));
  const usuarioId = idPositivo(req.get("x-usuario-id"));
  const sessaoId = idPositivo(req.get("x-sessao-id"));
  if (!clienteId || !usuarioId || !sessaoId) {
    return next(new ErroApi(401, "Não autorizado."));
  }
  // IP real do celular, informado pelo gateway (só para auditoria).
  const ip = String(req.get("x-forwarded-for") || "").split(",").pop().trim() || null;
  req.usuario = { clienteId, usuarioId, sessaoId, ip };
  return next();
}

module.exports = { somenteLocal, exigirGateway };
