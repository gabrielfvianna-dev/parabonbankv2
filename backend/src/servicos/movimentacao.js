// Movimentação de dinheiro: a única parte do código que mexe em saldo.
//
// Pix, pagamento de cobrança, empréstimo e parcelas passam por aqui. Regras:
//   - Sempre dentro de uma transação do banco (ou grava tudo, ou não grava nada).
//   - As contas envolvidas são travadas (FOR UPDATE) na mesma ordem (menor id primeiro):
//     duas operações ao mesmo tempo não gastam o mesmo saldo nem travam uma à outra.
//   - O saldo é calculado em centavos inteiros e conferido contra o limite da conta.
//   - Toda movimentação vira uma linha em transacao, com a descrição CIFRADA
//     (campo "transacao_descricao" no serviço de criptografia).
//   - O valor nunca vem do app sem ser conferido antes por quem chama (cobrança, limite, parcela).

"use strict";

const { ErroApi } = require("../utils/erros");
const { centavosParaTexto, textoParaCentavos } = require("../utils/dinheiro");
const internos = require("./internos");

const CAMPO_DESCRICAO = "transacao_descricao";

// Corta a descrição no tamanho da coluna (antes de cifrar).
const limitar = (texto) => String(texto || "").slice(0, 255);

// Cifra várias descrições de uma vez (fora da transação: é uma chamada de rede).
async function cifrarDescricoes(textos) {
  return internos.protegerLote(CAMPO_DESCRICAO, textos.map(limitar));
}

// Trava as contas e devolve { id: { saldo, limite, status } } em centavos.
async function travarContas(sql, ids) {
  const unicos = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  const linhas = await sql(
    `SELECT id, saldo, limite_cheque_especial, status FROM conta WHERE id IN (?) ORDER BY id FOR UPDATE`,
    [unicos],
  );
  const contas = {};
  for (const linha of linhas) {
    contas[Number(linha.id)] = {
      id: Number(linha.id),
      saldo: textoParaCentavos(linha.saldo),
      limite: textoParaCentavos(linha.limite_cheque_especial),
      status: linha.status,
    };
  }
  for (const id of unicos) {
    if (!contas[id] || contas[id].status !== "ATIVA") throw new ErroApi(400, "Uma das contas não está disponível.");
  }
  return contas;
}

// Lança um débito ou crédito numa conta já travada e atualiza o saldo.
// sentido: -1 = sai dinheiro, +1 = entra dinheiro. Devolve o id da transação.
// dataHora (opcional) só é usada pelas ferramentas de teste (/api/dev), para simular meses anteriores.
async function lancar(sql, conta, { sentido, centavos, tipo, descricaoCifrada, identificador, dataHora = null }) {
  const anterior = conta.saldo;
  const posterior = anterior + sentido * centavos;
  if (sentido < 0 && posterior < -conta.limite) {
    throw new ErroApi(400, "Saldo insuficiente.");
  }
  await sql("UPDATE conta SET saldo = ? WHERE id = ?", [centavosParaTexto(posterior), conta.id]);
  const resultado = await sql(
    `INSERT INTO transacao (conta_id, tipo, valor, descricao_cifrada, saldo_anterior, saldo_posterior, status,
                            identificador, data_hora)
     VALUES (?, ?, ?, ?, ?, ?, 'CONCLUIDA', ?, COALESCE(?, NOW()))`,
    [conta.id, tipo, centavosParaTexto(centavos), descricaoCifrada, centavosParaTexto(anterior),
      centavosParaTexto(posterior), identificador, dataHora],
  );
  conta.saldo = posterior; // a mesma conta pode ter mais de um lançamento na mesma transação
  return resultado.insertId;
}

// Abre as descrições de uma lista de linhas de transacao (extrato).
// Linhas antigas, de antes da cifra, ainda podem ter só "descricao" em texto.
async function abrirDescricoes(linhas) {
  const abertas = await internos.abrirLote(CAMPO_DESCRICAO, linhas.map((l) => l.descricao_cifrada ?? null));
  return linhas.map((linha, i) => ({ ...linha, descricao: abertas[i] ?? linha.descricao ?? null }));
}

module.exports = { cifrarDescricoes, travarContas, lancar, abrirDescricoes, CAMPO_DESCRICAO };
