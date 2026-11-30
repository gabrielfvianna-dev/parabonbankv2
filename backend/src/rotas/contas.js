// Rotas de contas. Toda conta pedida é conferida: só responde se for do cliente logado.
//
//   GET /api/contas                    contas do cliente
//   GET /api/contas/:id                uma conta (saldo, agência, número)
//   GET /api/contas/:id/extrato        movimentações (?limit=1..100 &page=1..)

"use strict";

const { Router } = require("express");
const contas = require("../servicos/contas");
const formatar = require("../utils/formatadores");
const { ErroApi } = require("../utils/erros");

const rotas = Router();

// Id da URL: só número inteiro positivo. Qualquer outra coisa vira 404 (nunca chega ao SQL).
function idDaConta(req) {
  const texto = req.params.id;
  if (!/^\d{1,18}$/.test(texto) || Number(texto) <= 0) throw new ErroApi(404, "Conta não encontrada.");
  return Number(texto);
}

// Número da query com limites: fora do intervalo usa o mais próximo permitido.
function numeroEntre(valor, minimo, maximo, padrao) {
  const numero = Number.parseInt(valor, 10);
  if (!Number.isFinite(numero)) return padrao;
  return Math.min(Math.max(numero, minimo), maximo);
}

rotas.get("/", async (req, res) => {
  res.json({ contas: await contas.contasDoCliente(req.usuario.clienteId) });
});

rotas.get("/:id", async (req, res) => {
  const linha = await contas.contaDoCliente(idDaConta(req), req.usuario.clienteId);
  res.json({ conta: formatar.conta(linha) });
});

rotas.get("/:id/extrato", async (req, res) => {
  const limite = numeroEntre(req.query.limit, 1, 100, 50);
  const pagina = numeroEntre(req.query.page, 1, 10000, 1);
  res.json(await contas.extrato(idDaConta(req), req.usuario.clienteId, { limite, pagina }));
});

module.exports = rotas;
