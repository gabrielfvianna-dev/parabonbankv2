// Rotas da maquininha no celular (cobrança presencial).
//
// Quem RECEBE:
//   GET  /api/maquininha                        últimas cobranças e o total vendido hoje
//   POST /api/maquininha                        { amount, description } -> cobrança com código de 6 dígitos (10 min)
//   GET  /api/maquininha/:id                    situação (a tela pergunta a cada 2 s: "já pagou?")
//   POST /api/maquininha/:id/cancelar
//   POST /api/maquininha/:id/rosto              { cpf, photos: [frente, virado] } Face Pay de quem paga, neste celular
// Quem PAGA (no app dele):
//   GET  /api/maquininha/codigo/:codigo         quem recebe, valor, descrição
//   POST /api/maquininha/codigo/:codigo/cartao  { cardId, installments?, password? } cartão por aproximação
//   POST /api/maquininha/codigo/:codigo/pix     { password } (ou o passe do rosto)

"use strict";

const { Router } = require("express");
const maquininha = require("../servicos/maquininha");

const rotas = Router();

rotas.get("/", async (req, res) => {
  res.json(await maquininha.recentes(req.usuario));
});

rotas.post("/", async (req, res) => {
  res.status(201).json(await maquininha.criar(req.body, req.usuario));
});

// Antes de "/:id", para "codigo" não ser lido como um id.
rotas.get("/codigo/:codigo", async (req, res) => {
  res.json(await maquininha.consultarCodigo(req.params.codigo, req.usuario));
});

rotas.post("/codigo/:codigo/cartao", async (req, res) => {
  res.json(await maquininha.pagarComCartao(req.params.codigo, req.body, req.usuario));
});

rotas.post("/codigo/:codigo/pix", async (req, res) => {
  res.json(await maquininha.pagarComPix(req.params.codigo, req.body, req.usuario));
});

rotas.get("/:id", async (req, res) => {
  res.json({ charge: await maquininha.detalhe(req.params.id, req.usuario) });
});

rotas.post("/:id/cancelar", async (req, res) => {
  res.json(await maquininha.cancelar(req.params.id, req.usuario));
});

rotas.post("/:id/rosto", async (req, res) => {
  res.json(await maquininha.pagarComRosto(req.params.id, req.body, req.usuario));
});

module.exports = rotas;
