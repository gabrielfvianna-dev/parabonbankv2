// Ferramentas de TESTE. Só existem quando PERMITIR_DEPOSITO_TESTE=true no backend/.env (ver app.js).
// Em produção: false (as rotas somem).
//
//   POST /api/dev/depositar            { amount }                  dinheiro de mentira na sua conta (até R$ 10.000)
//   POST /api/dev/pagar-salario        { key, amount, months, skipMonths }  (conta EMPRESA) paga salário à pessoa
//                                                                  da chave, um por mês para trás (pulando os skipMonths
//                                                                  mais recentes), tudo ou nada, para testar o consignado CLT
//   POST /api/dev/simular-vendas       { key, amount, months, skipMonths }  a conta logada compra da EMPRESA da chave
//                                                                  todo mês (forma o faturamento, para o capital de giro)
//   POST /api/dev/adiantar-vencimento  { }                         a próxima parcela de cada empréstimo seu vence
//                                                                  hoje e o débito automático roda na hora
//   POST /api/dev/adiantar-mensalidade { }                         seus seguros "voltam" 1 mês: a próxima mensalidade vence
//                                                                  e a cobrança roda na hora (testa suspensão sem saldo)
//   POST /api/dev/compra-cartao        { cardId, merchant, amount, installments, category, date? }  compra de mentira
//                                                                  num cartão seu (não temos maquininha de verdade)
//   POST /api/dev/virar-fatura         { reference }               a fatura AAAA-MM fecha e vence ontem (testa o rotativo)
//   POST /api/dev/decidir-contestacao  { disputeId, approve }      faz o papel da equipe de disputas: aceita (devolve
//                                                                  o dinheiro) ou nega uma contestação sua
//   POST /api/dev/decidir-sinistro     { claimId, approve }        faz o papel da equipe de sinistros: aprova (paga a
//                                                                  indenização na conta) ou nega um aviso seu

"use strict";

const { Router } = require("express");
const { consultar, transacao } = require("../db");
const { ErroApi } = require("../utils/erros");
const { valorDoAppParaCentavos, centavosParaTexto, centavosParaReais } = require("../utils/dinheiro");
const contas = require("../servicos/contas");
const clientes = require("../servicos/clientes");
const internos = require("../servicos/internos");
const auditoria = require("../servicos/auditoria");
const movimentacao = require("../servicos/movimentacao");
const { localizarDestino, gerarEndToEnd } = require("../servicos/pix");
const consignado = require("../tarefas/consignado");
const tarefaSeguros = require("../tarefas/seguros");
const seguros = require("../servicos/seguros");
const faturas = require("../servicos/faturas");
const contestacoes = require("../servicos/contestacoes");

const rotas = Router();

rotas.post("/depositar", async (req, res) => {
  const centavos = valorDoAppParaCentavos(req.body?.amount);
  if (!centavos || centavos <= 0 || centavos > 1000000) {
    throw new ErroApi(400, "Informe um valor entre R$ 0,01 e R$ 10.000,00.");
  }
  const conta = await contas.contaPrincipal(req.usuario.clienteId);
  const identificador = `DEP-${(await internos.bytesAleatorios()).toString("hex").slice(0, 24)}`;
  const [descricao] = await movimentacao.cifrarDescricoes(["Depósito de teste"]);

  const saldo = await transacao(async (sql) => {
    const travadas = await movimentacao.travarContas(sql, [conta.id]);
    await movimentacao.lancar(sql, travadas[Number(conta.id)], {
      sentido: +1, centavos, tipo: "DEPOSITO", descricaoCifrada: descricao, identificador,
    });
    await auditoria.registrar(
      { acao: "DEPOSITO_TESTE", entidade: "conta", entidadeId: conta.id, resultado: "SUCESSO", usuario: req.usuario },
      sql,
    );
    return travadas[Number(conta.id)].saldo;
  });

  res.json({ message: "Depósito de teste feito.", balance: centavosParaReais(saldo) });
});

// Lê e confere os parâmetros comuns de pagamentos mensais de teste.
function lerMensal(corpo, maximoCentavos, rotulo) {
  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (!centavos || centavos <= 0 || centavos > maximoCentavos) {
    throw new ErroApi(400, `Informe ${rotulo} de até ${(maximoCentavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`);
  }
  const meses = Number(corpo?.months ?? 3);
  if (!Number.isInteger(meses) || meses < 1 || meses > 12) throw new ErroApi(400, "Informe de 1 a 12 meses.");
  // Pular os N meses mais recentes: completa um histórico mais antigo sem pagar de novo os recentes.
  const pular = Number(corpo?.skipMonths ?? 0);
  if (!Number.isInteger(pular) || pular < 0 || pular > 11) throw new ErroApi(400, "skipMonths deve ser de 0 a 11.");
  return { centavos, meses, pular };
}

// Um Pix por mês, da conta logada para a chave (hoje, -30 dias, -60 dias...), tudo numa transação só:
// ou paga todos os meses, ou nenhum (nada de histórico pela metade). O dinheiro sai de verdade da conta.
async function pagamentosMensais({ usuario, destino, centavos, meses, pular, textoSaida, textoEntrada, acao }) {
  const origem = await contas.contaPrincipal(usuario.clienteId);
  if (Number(destino.conta_id) === Number(origem.id)) throw new ErroApi(400, "A conta não pode pagar a si mesma.");

  const textos = [];
  for (let i = 0; i < meses; i++) textos.push(textoSaida, textoEntrada);
  const descricoes = await movimentacao.cifrarDescricoes(textos);
  const { cifrados } = await internos.proteger({ chave_pix: destino.chaveNormalizada });
  const identificadores = [];
  for (let i = 0; i < meses; i++) identificadores.push(gerarEndToEnd(await internos.bytesAleatorios(), origem.codigo_banco));

  await transacao(async (sql) => {
    const travadas = await movimentacao.travarContas(sql, [origem.id, destino.conta_id]);
    const contaOrigem = travadas[Number(origem.id)];
    if (contaOrigem.saldo < centavos * meses) {
      throw new ErroApi(400, `Saldo insuficiente: são precisos ${centavosParaReais(centavos * meses).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} para os ${meses} meses.`);
    }
    for (let i = 0; i < meses; i++) {
      const endToEnd = identificadores[i];
      const [{ quando }] = await sql("SELECT NOW() - INTERVAL ? DAY AS quando", [(i + pular) * 30]);
      const debitoId = await movimentacao.lancar(sql, contaOrigem, {
        sentido: -1, centavos, tipo: "PIX_ENVIADO", descricaoCifrada: descricoes[2 * i], identificador: `${endToEnd}-D`, dataHora: quando,
      });
      const creditoId = await movimentacao.lancar(sql, travadas[Number(destino.conta_id)], {
        sentido: +1, centavos, tipo: "PIX_RECEBIDO", descricaoCifrada: descricoes[2 * i + 1], identificador: `${endToEnd}-C`, dataHora: quando,
      });
      await sql(
        `INSERT INTO pix (conta_origem_id, conta_destino_id, chave_destino_cifrada, valor, end_to_end_id, status,
                          data_hora, transacao_origem_id, transacao_destino_id)
         VALUES (?, ?, ?, ?, ?, 'CONCLUIDO', ?, ?, ?)`,
        [origem.id, destino.conta_id, cifrados.chave_pix, centavosParaTexto(centavos), endToEnd, quando, debitoId, creditoId],
      );
    }
  });
  await auditoria.registrar({ acao, entidade: "conta", entidadeId: origem.id, resultado: "SUCESSO", usuario });
}

// Salário de teste: a EMPRESA logada paga a pessoa da chave, um Pix por mês.
// Assim o "quanto ganha" e o consignado CLT podem ser testados.
rotas.post("/pagar-salario", async (req, res) => {
  const empresa = await clientes.buscarLinha(req.usuario.clienteId);
  if (empresa.tipo_pessoa !== "PJ") throw new ErroApi(400, "Só uma conta empresarial (CNPJ) paga salário.");
  const { centavos, meses, pular } = lerMensal(req.body, 2000000, "um salário");
  const destino = await localizarDestino(String(req.body?.key || ""));
  if (!destino) throw new ErroApi(404, "Chave Pix do funcionário não encontrada.");
  const nomeFuncionario = destino.nome_social || destino.nome_completo;
  await pagamentosMensais({
    usuario: req.usuario, destino, centavos, meses, pular, acao: "SALARIO_TESTE",
    textoSaida: `Salário pago a ${nomeFuncionario}`,
    textoEntrada: `Salário recebido de ${empresa.nome_social || empresa.nome_completo}`,
  });
  res.json({ message: `${meses} salário(s) de teste pago(s) a ${nomeFuncionario}.` });
});

// Vendas de teste: a conta logada COMPRA da empresa da chave, um Pix por mês.
// Forma o faturamento da empresa para testar o capital de giro.
rotas.post("/simular-vendas", async (req, res) => {
  const comprador = await clientes.buscarLinha(req.usuario.clienteId);
  const { centavos, meses, pular } = lerMensal(req.body, 5000000, "um valor de vendas por mês");
  const destino = await localizarDestino(String(req.body?.key || ""));
  if (!destino) throw new ErroApi(404, "Chave Pix da empresa não encontrada.");
  const [empresa] = await consultar("SELECT tipo_pessoa FROM cliente WHERE id = ?", [destino.cliente_id]);
  if (empresa?.tipo_pessoa !== "PJ") throw new ErroApi(400, "A chave precisa ser de uma conta empresarial (CNPJ).");
  const nomeEmpresa = destino.nome_social || destino.nome_completo;
  await pagamentosMensais({
    usuario: req.usuario, destino, centavos, meses, pular, acao: "VENDAS_TESTE",
    textoSaida: `Compra em ${nomeEmpresa}`,
    textoEntrada: `Venda para ${comprador.nome_social || comprador.nome_completo}`,
  });
  res.json({ message: `${meses} mês(es) de vendas de teste para ${nomeEmpresa}.` });
});
// A próxima parcela aberta de cada empréstimo seu vence HOJE; o débito automático do consignado roda na hora.
rotas.post("/adiantar-vencimento", async (req, res) => {
  const proximas = await consultar(
    `SELECT MIN(p.id) AS id FROM parcela_emprestimo p JOIN emprestimo e ON e.id = p.emprestimo_id
      WHERE e.cliente_id = ? AND e.status = 'CONTRATADO' AND p.status IN ('ABERTA','ATRASADA')
      GROUP BY e.id`,
    [req.usuario.clienteId],
  );
  if (!proximas.length) throw new ErroApi(404, "Você não tem parcelas em aberto.");
  await consultar("UPDATE parcela_emprestimo SET vencimento = CURDATE() WHERE id IN (?) AND vencimento > CURDATE()", [
    proximas.map((p) => p.id),
  ]);
  const resultado = await consignado.processar({ clienteId: req.usuario.clienteId });
  res.json({
    message: "Próximas parcelas vencendo hoje. Débito automático processado.",
    debited: resultado.descontadas,
    withoutBalance: resultado.semSaldo,
  });
});

rotas.post("/adiantar-mensalidade", async (req, res) => {
  // "Volta o calendário" um mês nos seus seguros: como se a contratação e as mensalidades pagas
  // tivessem acontecido 1 mês antes. Assim a próxima mensalidade vence e é cobrada agora, sem repetir
  // o mês que já foi pago (o banco não deixa cobrar o mesmo mês duas vezes).
  const resultado = await transacao(async (sql) => {
    const apolices = await sql(
      "SELECT id FROM seguro_apolice WHERE cliente_id = ? AND status IN ('ATIVA','SUSPENSA') AND proximo_vencimento > CURDATE() FOR UPDATE",
      [req.usuario.clienteId],
    );
    if (!apolices.length) return { affectedRows: 0 };
    const ids = apolices.map((a) => a.id);
    await sql("UPDATE seguro_pagamento SET competencia = competencia - INTERVAL 1 MONTH WHERE apolice_id IN (?) ORDER BY competencia", [ids]);
    return sql(
      `UPDATE seguro_apolice SET inicio_vigencia = inicio_vigencia - INTERVAL 1 MONTH, aceite_em = aceite_em - INTERVAL 1 MONTH,
              proximo_vencimento = proximo_vencimento - INTERVAL 1 MONTH WHERE id IN (?)`,
      [ids],
    );
  });
  const cobranca = await tarefaSeguros.processar({ clienteId: req.usuario.clienteId });
  res.json({
    message: "Mensalidades vencendo hoje. Cobrança processada.",
    moved: resultado.affectedRows,
    paid: cobranca.pagas,
    suspended: cobranca.suspensas,
    canceled: cobranca.canceladas,
  });
});

rotas.post("/compra-cartao", async (req, res) => {
  res.status(201).json(await faturas.registrarCompra(req.body, req.usuario));
});

rotas.post("/virar-fatura", async (req, res) => {
  const referencia = String(req.body?.reference || "");
  const r = await consultar(
    `UPDATE cartao_fatura SET fechamento = CURDATE() - INTERVAL 8 DAY, vencimento = CURDATE() - INTERVAL 1 DAY
      WHERE cliente_id = ? AND referencia = ? AND status IN ('ABERTA','FECHADA')`,
    [req.usuario.clienteId, referencia],
  );
  if (!r.affectedRows) throw new ErroApi(404, "Fatura aberta ou fechada não encontrada.");
  await faturas.atualizarFaturas(req.usuario.clienteId);
  res.json({ message: "Fatura fechada e vencida ontem. Rotativo processado." });
});

rotas.post("/decidir-contestacao", async (req, res) => {
  if (typeof req.body?.approve !== "boolean") throw new ErroApi(400, "Informe approve: true ou false.");
  res.json(await contestacoes.decidir(req.body?.disputeId, req.body.approve, req.usuario));
});

rotas.post("/decidir-sinistro", async (req, res) => {
  if (typeof req.body?.approve !== "boolean") throw new ErroApi(400, "Informe approve: true ou false.");
  res.json(await seguros.decidirSinistro(req.body?.claimId, req.body.approve, req.usuario));
});

module.exports = rotas;
