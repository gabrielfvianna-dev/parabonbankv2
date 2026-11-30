// Fechamento e vencimento das faturas do cartão, de hora em hora.
//
// As faturas também são conferidas sempre que alguém abre a tela (servicos/faturas.js), mas esta
// tarefa garante que quem não abre o app também tenha a fatura fechada e o rotativo lançado no dia certo.
// Antes da migração 014, as tabelas não existem: a tarefa simplesmente não faz nada.

"use strict";

const faturas = require("../servicos/faturas");

const UMA_HORA = 60 * 60 * 1000;
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];
let rodando = false;

async function processar() {
  if (rodando) return 0;
  rodando = true;
  try {
    let clientes;
    try {
      clientes = await faturas.clientesComFaturaPendente();
    } catch (erro) {
      if (SEM_TABELA.includes(erro.code)) return 0;
      throw erro;
    }
    for (const clienteId of clientes) {
      try {
        await faturas.atualizarFaturas(clienteId);
      } catch (erro) {
        console.error("erro ao fechar fatura:", erro.code || erro.message);
      }
    }
    if (clientes.length) console.log(`faturas: ${clientes.length} cliente(s) com fatura fechada ou rolada.`);
    return clientes.length;
  } finally {
    rodando = false;
  }
}

function iniciar() {
  const rodar = () => processar().catch((erro) => console.error("erro nas faturas:", erro.code || erro.message));
  setTimeout(rodar, 25 * 1000).unref();
  setInterval(rodar, UMA_HORA).unref();
}

module.exports = { processar, iniciar };
