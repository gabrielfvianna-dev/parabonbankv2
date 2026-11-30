// Carnê do empréstimo: um boleto do Parabon Bank para cada parcela.
//
// - Emitido inteiro na contratação (e, para empréstimos antigos, pela tarefa que roda quando os módulos sobem).
// - Quem emite é o banco: o boleto não tem cliente emissor, tem a parcela (cobranca.parcela_emprestimo_id).
// - Débito automático (consignado, capital de giro, Pronampe, antecipação): o boleto fica "programado"
//   e o próprio débito dá baixa nele. A pessoa também pode pagar o boleto antes.
// - Pago (por boleto, app ou débito) -> boleto PAGA. Quitação antecipada ou desistência -> CANCELADA.
// - A descrição vai cifrada (campo "cobranca_descricao"), como em todo boleto.

"use strict";

const { consultar, transacao } = require("../db");
const { centavosParaTexto, textoParaCentavos } = require("../utils/dinheiro");
const boleto = require("../utils/boleto");
const internos = require("./internos");

const CAMPO_DESCRICAO = "cobranca_descricao";

// Parte que usa a rede (fica FORA da transação): aleatórios e descrições cifradas.
// itens: [{ centavos, vencimento ("AAAA-MM-DD"), texto }]
async function prepararBoletos(itens) {
  const bytes = await Promise.all(itens.map(() => internos.bytesAleatorios()));
  const cifradas = [];
  for (let i = 0; i < itens.length; i += 50) {
    cifradas.push(...(await internos.protegerLote(CAMPO_DESCRICAO, itens.slice(i, i + 50).map((x) => x.texto.slice(0, 140)))));
  }
  return itens.map((item, i) => {
    const { codigoBarras, linhaDigitavel } = boleto.gerar({
      centavos: item.centavos, vencimentoIso: item.vencimento, campoLivre: boleto.campoLivre(bytes[i].subarray(7)),
    });
    return { codigo: boleto.gerarCodigo(bytes[i]), codigoBarras, linhaDigitavel, descricaoCifrada: cifradas[i] };
  });
}

// Parte que grava (DENTRO da transação do contrato): um boleto para cada parcela.
// parcelas: [{ id, centavos, vencimento }] na mesma ordem dos "preparados".
async function inserirBoletos(sql, { pagadorClienteId, parcelas, preparados }) {
  for (const [i, p] of parcelas.entries()) {
    const b = preparados[i];
    await sql(
      `INSERT INTO cobranca (codigo, codigo_barras, linha_digitavel, emissor_cliente_id, emissor_conta_id,
                             pagador_cliente_id, valor, descricao_cifrada, vencimento, parcela_emprestimo_id)
       VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
      [b.codigo, b.codigoBarras, b.linhaDigitavel, pagadorClienteId, centavosParaTexto(p.centavos),
        b.descricaoCifrada, p.vencimento, p.id],
    );
  }
}

// Texto do boleto de uma parcela (vai cifrado).
const textoDaParcela = ({ numero, total, produto, contrato, automatico }) =>
  `Parcela ${numero}/${total} - ${produto}${contrato ? ` (${contrato})` : ""}${automatico ? " - débito automático programado" : ""}`;

// Baixa no boleto da parcela: PAGA (com a transação que pagou) ou CANCELADA (quitação/desistência).
async function baixarBoleto(sql, parcelaId, { status, transacaoId = null, contaPagadoraId = null }) {
  try {
    await sql(
      `UPDATE cobranca SET status = ?, paga_em = IF(? = 'PAGA', NOW(), paga_em),
              transacao_pagador_id = COALESCE(?, transacao_pagador_id), pagador_conta_id = COALESCE(?, pagador_conta_id)
        WHERE parcela_emprestimo_id = ? AND status = 'PENDENTE'`,
      [status, status, transacaoId, contaPagadoraId, parcelaId],
    );
  } catch (erro) {
    if (erro.code !== "ER_BAD_FIELD_ERROR") throw erro; // antes da migração 009 não há carnê
  }
}

// Empréstimos contratados antes do carnê: emite os boletos que faltam (parcelas em aberto).
async function garantirBoletos({ limite = 300 } = {}) {
  let faltando;
  try {
    faltando = await consultar(
      `SELECT p.id, p.numero_parcela, p.valor, DATE_FORMAT(p.vencimento, '%Y-%m-%d') AS vencimento,
              e.id AS emprestimo_id, e.cliente_id, e.tipo, e.quantidade_parcelas
         FROM parcela_emprestimo p
         JOIN emprestimo e ON e.id = p.emprestimo_id
         LEFT JOIN cobranca c ON c.parcela_emprestimo_id = p.id
        WHERE e.status = 'CONTRATADO' AND p.status IN ('ABERTA','ATRASADA') AND c.id IS NULL
        ORDER BY e.id, p.numero_parcela LIMIT ?`,
      [limite],
    );
  } catch (erro) {
    if (erro.code === "ER_BAD_FIELD_ERROR") return 0; // migração 009 ainda não aplicada
    throw erro;
  }
  if (!faltando.length) return 0;
  const { NOMES, DEBITO_AUTOMATICO } = require("./credito"); // aqui para não criar ciclo na carga
  const preparados = await prepararBoletos(faltando.map((p) => ({
    centavos: textoParaCentavos(p.valor),
    vencimento: p.vencimento,
    texto: textoDaParcela({
      numero: p.numero_parcela, total: p.quantidade_parcelas, produto: NOMES[p.tipo] || "Empréstimo",
      automatico: DEBITO_AUTOMATICO.includes(p.tipo),
    }),
  })));
  await transacao(async (sql) => {
    for (const [i, p] of faltando.entries()) {
      await inserirBoletos(sql, {
        pagadorClienteId: p.cliente_id,
        parcelas: [{ id: p.id, centavos: textoParaCentavos(p.valor), vencimento: p.vencimento }],
        preparados: [preparados[i]],
      });
    }
  });
  console.log(`carnê: ${faltando.length} boleto(s) de parcela emitido(s) para empréstimos antigos.`);
  return faltando.length;
}

module.exports = { prepararBoletos, inserirBoletos, textoDaParcela, baixarBoleto, garantirBoletos };
