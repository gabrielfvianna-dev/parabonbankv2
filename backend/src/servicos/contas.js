// Regras de contas: listar as contas do cliente, conferir que a conta é dele e montar o extrato.

"use strict";

const { consultar } = require("../db");
const formatar = require("../utils/formatadores");
const { ErroApi } = require("../utils/erros");
const movimentacao = require("./movimentacao");

// Colunas usadas da conta, com banco e agência (sem SELECT *).
const COLUNAS_CONTA = `c.id, c.numero_conta, c.digito, c.tipo_conta, c.saldo, c.limite_cheque_especial,
  c.status, c.data_abertura, a.codigo_agencia, a.digito AS digito_agencia, b.codigo_banco, t.tipo_titular`;

const DE_CONTAS_DO_CLIENTE = `FROM conta c
  JOIN titularidade t ON t.conta_id = c.id AND t.data_fim IS NULL
  JOIN agencia a ON a.id = c.agencia_id
  JOIN banco b ON b.id = a.banco_id
  WHERE t.cliente_id = ?`;

// Todas as contas em que o cliente é titular ou cotitular. A de titular vem primeiro.
async function contasDoCliente(clienteId) {
  const linhas = await consultar(
    `SELECT ${COLUNAS_CONTA} ${DE_CONTAS_DO_CLIENTE}
      ORDER BY t.tipo_titular = 'TITULAR' DESC, c.status = 'ATIVA' DESC, c.id`,
    [clienteId],
  );
  return linhas.map(formatar.conta);
}

// Uma conta, só se for do cliente logado. Conta de outra pessoa responde igual a conta
// inexistente (404): ninguém descobre ids de contas alheias tentando números.
async function contaDoCliente(contaId, clienteId) {
  const linhas = await consultar(`SELECT ${COLUNAS_CONTA} ${DE_CONTAS_DO_CLIENTE} AND c.id = ?`, [clienteId, contaId]);
  if (!linhas.length) throw new ErroApi(404, "Conta não encontrada.");
  return linhas[0];
}

// Conta principal para enviar Pix: a primeira ativa em que o cliente é titular.
async function contaPrincipal(clienteId) {
  const linhas = await consultar(
    `SELECT ${COLUNAS_CONTA} ${DE_CONTAS_DO_CLIENTE} AND c.status = 'ATIVA'
      ORDER BY t.tipo_titular = 'TITULAR' DESC, c.id LIMIT 1`,
    [clienteId],
  );
  if (!linhas.length) throw new ErroApi(404, "Você não tem uma conta ativa.");
  return linhas[0];
}

// Extrato: movimentações mais recentes primeiro. "limite" de 1 a 100; "pagina" começa em 1.
async function extrato(contaId, clienteId, { limite = 50, pagina = 1 } = {}) {
  const conta = await contaDoCliente(contaId, clienteId);
  const deslocamento = (pagina - 1) * limite;
  const linhas = await consultar(
    `SELECT id, tipo, valor, descricao, descricao_cifrada, data_hora, saldo_anterior, saldo_posterior,
            status, identificador
       FROM transacao
      WHERE conta_id = ?
      ORDER BY data_hora DESC, id DESC
      LIMIT ? OFFSET ?`,
    [conta.id, limite, deslocamento],
  );
  // As descrições têm nomes de pessoas: ficam cifradas e são abertas todas de uma vez.
  const abertas = await movimentacao.abrirDescricoes(linhas);
  return {
    conta: formatar.conta(conta),
    transacoes: abertas.map(formatar.transacao),
    pagina,
    limite,
  };
}

module.exports = { contasDoCliente, contaDoCliente, contaPrincipal, extrato, COLUNAS_CONTA };
