// Inicia os módulos de clientes, contas e Pix em 127.0.0.1:3001.
// Execução: node src/server.js  (o iniciar.js da raiz já faz isso junto com o resto).

"use strict";

const { config, validar } = require("./config");

try {
  validar();
} catch (erro) {
  console.error(`RuntimeError: configuração inválida:\n${erro.message}`);
  process.exit(1);
}

const app = require("./app");
const { pool } = require("./db");
const consignado = require("./tarefas/consignado");

// Débito automático das parcelas do consignado (logo depois de subir e de hora em hora).
consignado.iniciar();

// Mensalidades dos seguros (logo depois de subir e de hora em hora).
require("./tarefas/seguros").iniciar();

// Fechamento e rotativo das faturas do cartão (logo depois de subir e de hora em hora).
require("./tarefas/faturas").iniciar();

// Cartões corporativos antigos ganham o índice do CPF do funcionário (para aparecer no app dele).
require("./servicos/cartoes")
  .garantirIndiceDoTitular()
  .then((n) => n && console.log(`cartões corporativos ligados ao funcionário: ${n}`))
  .catch((erro) => console.error("erro ao ligar cartões ao funcionário:", erro.code || erro.message));

const servidor = app.listen(config.porta, config.host, () => {
  console.log(`módulos no ar em http://${config.host}:${config.porta}`);
  if (config.permitirDepositoTeste) {
    console.warn("warning: depósito de teste LIGADO (PERMITIR_DEPOSITO_TESTE=true). Desligue em produção.");
  }
});

// Fecha com calma: termina as requisições em andamento e as conexões com o banco.
function encerrar() {
  servidor.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", encerrar);
process.on("SIGTERM", encerrar);
