// Tratamento de erros: o app recebe sempre { message }, nunca detalhes internos
// (SQL, caminho de arquivo, pilha de chamadas). O detalhe fica só no log do servidor.

"use strict";

const { ErroApi } = require("../utils/erros");

function rotaNaoEncontrada(req, res) {
  res.status(404).json({ message: "Rota não encontrada." });
}

// eslint-disable-next-line no-unused-vars
function tratarErros(erro, req, res, next) {
  if (erro instanceof ErroApi) {
    return res.status(erro.status).json(erro.corpo());
  }
  // JSON malformado ou corpo grande demais (vêm do express.json).
  if (erro.type === "entity.parse.failed") {
    return res.status(400).json({ message: "JSON inválido." });
  }
  if (erro.type === "entity.too.large") {
    return res.status(413).json({ message: "Requisição muito grande." });
  }
  console.error(`erro inesperado em ${req.method} ${req.path}:`, erro.code || erro.name, erro.message);
  return res.status(500).json({ message: "Erro interno. Tente novamente mais tarde." });
}

module.exports = { rotaNaoEncontrada, tratarErros };
