// Cobrança das mensalidades dos seguros.
//
// Roda quando os módulos sobem e depois de hora em hora. Para cada apólice com mensalidade vencida
// (ativa ou suspensa), tenta cobrar UM mês por rodada:
//   - Tem saldo: debita, registra o pagamento do mês e marca o próximo vencimento. Se estava suspensa, volta a valer.
//   - Sem saldo: a cobertura fica SUSPENSA. Com 60 dias sem pagar, a apólice é cancelada.
// Nunca usa o limite da conta (só o saldo). O mesmo mês nunca é cobrado duas vezes (índice único no banco).
// Antes da migração 013, as tabelas não existem: a tarefa simplesmente não faz nada.

"use strict";

const { consultar } = require("../db");
const seguros = require("../servicos/seguros");

const UMA_HORA = 60 * 60 * 1000;
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];
let rodando = false;

// clienteId (opcional) limita a um cliente: usado pelo teste em /api/dev.
async function processar({ clienteId = null } = {}) {
  if (rodando) return { pagas: 0, suspensas: 0, canceladas: 0 };
  rodando = true;
  const resultado = { pagas: 0, suspensas: 0, canceladas: 0 };
  try {
    let vencidas;
    try {
      vencidas = await consultar(
        `SELECT id FROM seguro_apolice
          WHERE status IN ('ATIVA','SUSPENSA') AND proximo_vencimento <= CURDATE() ${clienteId ? "AND cliente_id = ?" : ""}
          ORDER BY proximo_vencimento, id LIMIT 500`,
        clienteId ? [clienteId] : [],
      );
    } catch (erro) {
      if (SEM_TABELA.includes(erro.code)) return resultado;
      throw erro;
    }
    for (const { id } of vencidas) {
      try {
        const situacao = await seguros.cobrarMensalidade(id);
        if (situacao === "paga") resultado.pagas++;
        if (situacao === "suspensa") resultado.suspensas++;
        if (situacao === "cancelada") resultado.canceladas++;
      } catch (erro) {
        console.error("erro na mensalidade do seguro:", erro.code || erro.message);
      }
    }
    if (resultado.pagas || resultado.suspensas || resultado.canceladas) {
      console.log(`seguros: ${resultado.pagas} mensalidade(s) paga(s), ${resultado.suspensas} suspensa(s), ${resultado.canceladas} cancelada(s).`);
    }
    return resultado;
  } finally {
    rodando = false;
  }
}

function iniciar() {
  const rodar = () => processar().catch((erro) => console.error("erro nas mensalidades:", erro.code || erro.message));
  setTimeout(rodar, 20 * 1000).unref(); // primeira rodada logo depois de subir
  setInterval(rodar, UMA_HORA).unref();
}

module.exports = { processar, iniciar };
