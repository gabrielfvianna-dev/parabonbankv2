// Maquininha no celular (cobrança presencial): quem recebe digita o valor e o app vira uma maquininha.
//
// Quem RECEBE: cria a cobrança (valor + descrição) e recebe um código de 6 dígitos que vale 10 minutos.
//   A tela fica perguntando "já pagou?" a cada 2 segundos. Pode cancelar enquanto estiver aberta.
// Quem PAGA escolhe:
//   CARTÃO por aproximação  no app dele, com o código: escolhe o cartão Parabon e aproxima. Vira COMPRA na
//                           fatura dele (pode parcelar). Aproximação sem senha até R$ 200 (como no mercado);
//                           acima disso, pede a senha (ou o rosto). O cartão precisa estar com aproximação ligada.
//   PIX                     no app dele, com o código: sai do saldo dele, com a senha (ou o rosto).
//   FACE                    no celular de QUEM RECEBE: a pessoa digita o CPF e olha para a câmera. O rosto é
//                           comparado só com o cadastro daquele CPF e só vale para quem ligou "Pagar com o rosto
//                           em lojas", até o limite que escolheu.
// Em todos: o dinheiro entra na hora na conta de quem recebe. A cobrança é travada (FOR UPDATE) e só pode
// ser paga UMA vez; tudo (cobrança, compra/débito e crédito) grava na mesma transação do banco.

"use strict";

const { consultar, transacao } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { valorDoAppParaCentavos, centavosParaTexto, textoParaCentavos, centavosParaReais } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const { cpfValido, somenteDigitos } = require("../validacoes/pix");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const clientes = require("./clientes");
const movimentacao = require("./movimentacao");
const faturas = require("./faturas");
const biometria = require("./biometria");

const CAMPO_DESCRICAO = "presencial_descricao";
const VALIDADE_MINUTOS = 10;
const VALOR_MAXIMO = 5000000; // R$ 50 mil por cobrança
const APROXIMACAO_SEM_SENHA = 20000; // R$ 200
const STATUS_APP = { ABERTA: "OPEN", PAGA: "PAID", CANCELADA: "CANCELED" };
const METODO_APP = { CARTAO: "CARD", PIX: "PIX", FACE: "FACE" };
const NOME_METODO = { CARTAO: "cartão por aproximação", PIX: "Pix", FACE: "Face Pay" };
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];

const reaisTexto = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const primeiroNome = (linha) => String(linha?.nome_social || linha?.nome_completo || "").split(" ")[0];

async function consultarMaquininha(sql, valores, executar = consultar) {
  try {
    return await executar(sql, valores);
  } catch (erro) {
    if (SEM_TABELA.includes(erro.code)) throw new ErroApi(503, "Maquininha ainda não liberada neste servidor.");
    throw erro;
  }
}

const COLUNAS = `p.id, p.codigo, p.recebedor_cliente_id, p.recebedor_conta_id, p.valor, p.descricao_cifrada, p.status, p.metodo,
  p.pagador_cliente_id, p.criada_em, p.paga_em, p.expira_em, (p.status = 'ABERTA' AND p.expira_em <= NOW()) AS vencida`;

async function paraApp(linhas) {
  const descricoes = await internos.abrirLote(CAMPO_DESCRICAO, linhas.map((l) => l.descricao_cifrada));
  const pagadores = await Promise.all(linhas.map((l) => (l.pagador_cliente_id ? clientes.buscarLinha(l.pagador_cliente_id) : null)));
  return linhas.map((l, i) => ({
    id: Number(l.id),
    code: l.codigo,
    amount: formatar.reais(l.valor),
    description: descricoes[i] || "",
    status: Number(l.vencida) ? "EXPIRED" : STATUS_APP[l.status],
    method: METODO_APP[l.metodo] || null,
    payerName: pagadores[i] ? primeiroNome(pagadores[i]) : null, // só o primeiro nome (privacidade)
    createdAt: formatar.dataHora(l.criada_em),
    paidAt: formatar.dataHora(l.paga_em),
    expiresAt: formatar.dataHora(l.expira_em),
  }));
}

// ------------------------------------------------------------ quem RECEBE

async function criar(corpo, usuario) {
  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (centavos === null || centavos <= 0 || centavos > VALOR_MAXIMO) {
    throw erroDeValidacao({ amount: `Informe um valor de R$ 0,01 a ${reaisTexto(VALOR_MAXIMO)}.` });
  }
  const descricao = String(corpo?.description ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  const conta = await contas.contaPrincipal(usuario.clienteId);
  const [cifrada] = descricao ? await internos.protegerLote(CAMPO_DESCRICAO, [descricao]) : [null];

  // Código de 6 dígitos sorteado pela criptografia, sem repetir entre as cobranças abertas.
  for (let tentativa = 0; tentativa < 10; tentativa += 1) {
    const codigo = String((await internos.bytesAleatorios()).readUInt32BE(0) % 1000000).padStart(6, "0");
    const [igual] = await consultarMaquininha(
      "SELECT id FROM cobranca_presencial WHERE codigo = ? AND status = 'ABERTA' AND expira_em > NOW() LIMIT 1", [codigo],
    );
    if (igual) continue;
    const nova = await consultarMaquininha(
      `INSERT INTO cobranca_presencial (codigo, recebedor_cliente_id, recebedor_conta_id, valor, descricao_cifrada, expira_em)
       VALUES (?, ?, ?, ?, ?, NOW() + INTERVAL ${VALIDADE_MINUTOS} MINUTE)`,
      [codigo, usuario.clienteId, conta.id, centavosParaTexto(centavos), cifrada],
    );
    await auditoria.registrar({ acao: "MAQUININHA_COBRAR", entidade: "cobranca_presencial", entidadeId: nova.insertId, resultado: "SUCESSO", usuario });
    return { charge: await detalhe(nova.insertId, usuario) };
  }
  throw new ErroApi(503, "Não foi possível gerar o código agora. Tente de novo.");
}

async function cobrancaDoRecebedor(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Cobrança não encontrada.");
  const [c] = await consultarMaquininha(`SELECT ${COLUNAS} FROM cobranca_presencial p WHERE p.id = ? AND p.recebedor_cliente_id = ?`, [id, usuario.clienteId]);
  if (!c) throw new ErroApi(404, "Cobrança não encontrada.");
  return c;
}

// A tela da maquininha pergunta isto a cada 2 segundos ("já pagou?").
async function detalhe(idTexto, usuario) {
  const [r] = await paraApp([await cobrancaDoRecebedor(idTexto, usuario)]);
  return r;
}

async function recentes(usuario) {
  const linhas = await consultarMaquininha(
    `SELECT ${COLUNAS} FROM cobranca_presencial p WHERE p.recebedor_cliente_id = ? ORDER BY p.id DESC LIMIT 20`, [usuario.clienteId],
  );
  const lista = await paraApp(linhas);
  const hoje = lista.filter((c) => c.status === "PAID" && String(c.paidAt).slice(0, 10) === new Date().toISOString().slice(0, 10));
  return { charges: lista, todayTotal: centavosParaReais(hoje.reduce((s, c) => s + Math.round(c.amount * 100), 0)), todayCount: hoje.length };
}

async function cancelar(idTexto, usuario) {
  const c = await cobrancaDoRecebedor(idTexto, usuario);
  const r = await consultar("UPDATE cobranca_presencial SET status = 'CANCELADA' WHERE id = ? AND status = 'ABERTA'", [c.id]);
  if (!r.affectedRows) throw new ErroApi(400, "Essa cobrança não está mais aberta.");
  return { message: "Cobrança cancelada." };
}

// ------------------------------------------------------------ quem PAGA (no app dele, pelo código)

async function abertaPorCodigo(codigo, executar = consultar, travar = false) {
  if (!/^\d{6}$/.test(String(codigo))) throw new ErroApi(404, "Código não encontrado. Confira os 6 números.");
  const [c] = await consultarMaquininha(
    `SELECT ${COLUNAS} FROM cobranca_presencial p
      WHERE p.codigo = ? AND p.status = 'ABERTA' AND p.expira_em > NOW() ORDER BY p.id DESC LIMIT 1 ${travar ? "FOR UPDATE" : ""}`,
    [codigo], executar,
  );
  if (!c) throw new ErroApi(404, "Código não encontrado ou expirado. Peça para gerar de novo.");
  return c;
}

async function consultarCodigo(codigo, usuario) {
  const c = await abertaPorCodigo(codigo);
  if (Number(c.recebedor_cliente_id) === Number(usuario.clienteId)) throw new ErroApi(400, "Essa cobrança é sua.");
  const recebedor = await clientes.buscarLinha(c.recebedor_cliente_id);
  const [r] = await paraApp([c]);
  return { charge: { ...r, merchant: recebedor.nome_social || recebedor.nome_completo, cardWithoutPasswordUpTo: centavosParaReais(APROXIMACAO_SEM_SENHA) } };
}

// Cartão por aproximação: compra na fatura de quem paga + crédito para quem recebe, juntos.
async function pagarComCartao(codigo, corpo, usuario) {
  const c = await abertaPorCodigo(codigo);
  if (Number(c.recebedor_cliente_id) === Number(usuario.clienteId)) throw new ErroApi(400, "Essa cobrança é sua.");
  const valor = textoParaCentavos(c.valor);
  const recebedor = await clientes.buscarLinha(c.recebedor_cliente_id);
  const loja = (recebedor.nome_social || recebedor.nome_completo).slice(0, 60);

  const ctx = await faturas.prepararCompra(
    { cardId: corpo?.cardId, merchant: loja, amount: centavosParaTexto(valor), installments: corpo?.installments ?? 1, category: "COMPRAS" },
    usuario,
  );
  if (!Number(ctx.linha.aproximacao)) throw new ErroApi(400, "A aproximação está desligada neste cartão. Ligue em Configurar.");
  if (valor > APROXIMACAO_SEM_SENHA) {
    if (typeof corpo?.password !== "string" || !corpo.password) {
      throw erroDeValidacao({ password: `Acima de ${reaisTexto(APROXIMACAO_SEM_SENHA)}, confirme com a senha ou o rosto.` });
    }
    await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  }
  const [desc] = await movimentacao.cifrarDescricoes([`Venda na maquininha (cartão) · código ${c.codigo}`]);

  await transacao(async (sql) => {
    const atual = await abertaPorCodigo(codigo, sql, true); // trava: só um pagamento passa
    if (Number(atual.id) !== Number(c.id)) throw new ErroApi(409, "A cobrança mudou. Confira de novo.");
    const compraId = await faturas.gravarCompra(sql, ctx, usuario);
    const travadas = await movimentacao.travarContas(sql, [c.recebedor_conta_id]);
    const credito = await movimentacao.lancar(sql, travadas[Number(c.recebedor_conta_id)], {
      sentido: 1, centavos: valor, tipo: "VENDA_RECEBIDA", descricaoCifrada: desc, identificador: `MAQ-${c.id}-C`,
    });
    await sql(
      `UPDATE cobranca_presencial SET status = 'PAGA', metodo = 'CARTAO', pagador_cliente_id = ?, compra_id = ?,
              transacao_recebedor_id = ?, paga_em = NOW() WHERE id = ?`,
      [usuario.clienteId, compraId, credito, c.id],
    );
    await auditoria.registrar({ acao: "MAQUININHA_PAGA_CARTAO", entidade: "cobranca_presencial", entidadeId: c.id, resultado: "SUCESSO", usuario }, sql);
  });
  return { message: `Pago ${reaisTexto(valor)} para ${loja} no cartão final ${ctx.linha.final}.` };
}

// Transferência da conta de quem paga para quem recebe (Pix e Face Pay).
async function transferir(c, pagadorClienteId, metodo, usuarioAuditoria) {
  if (Number(c.recebedor_cliente_id) === Number(pagadorClienteId)) throw new ErroApi(400, "Essa cobrança é sua.");
  const valor = textoParaCentavos(c.valor);
  const contaPagador = await contas.contaPrincipal(pagadorClienteId);
  const recebedor = await clientes.buscarLinha(c.recebedor_cliente_id);
  const pagador = await clientes.buscarLinha(pagadorClienteId);
  const [descSaida, descEntrada] = await movimentacao.cifrarDescricoes([
    `${NOME_METODO[metodo]} na maquininha de ${primeiroNome(recebedor)} · código ${c.codigo}`,
    `Venda na maquininha (${NOME_METODO[metodo]}) de ${primeiroNome(pagador)} · código ${c.codigo}`,
  ]);

  try {
    await transacao(async (sql) => {
      const atual = await abertaPorCodigo(c.codigo, sql, true); // trava: só um pagamento passa
      if (Number(atual.id) !== Number(c.id)) throw new ErroApi(409, "A cobrança mudou. Confira de novo.");
      const travadas = await movimentacao.travarContas(sql, [contaPagador.id, c.recebedor_conta_id]);
      const debito = await movimentacao.lancar(sql, travadas[Number(contaPagador.id)], {
        sentido: -1, centavos: valor, tipo: "PAGAMENTO_PRESENCIAL", descricaoCifrada: descSaida, identificador: `MAQ-${c.id}-D`,
      });
      const credito = await movimentacao.lancar(sql, travadas[Number(c.recebedor_conta_id)], {
        sentido: 1, centavos: valor, tipo: "VENDA_RECEBIDA", descricaoCifrada: descEntrada, identificador: `MAQ-${c.id}-C`,
      });
      await sql(
        `UPDATE cobranca_presencial SET status = 'PAGA', metodo = ?, pagador_cliente_id = ?, transacao_pagador_id = ?,
                transacao_recebedor_id = ?, paga_em = NOW() WHERE id = ?`,
        [metodo, pagadorClienteId, debito, credito, c.id],
      );
      await auditoria.registrar({ acao: `MAQUININHA_PAGA_${metodo}`, entidade: "cobranca_presencial", entidadeId: c.id, resultado: "SUCESSO", usuario: usuarioAuditoria }, sql);
    });
  } catch (erro) {
    if (erro.message === "Saldo insuficiente.") throw new ErroApi(400, "Saldo insuficiente para pagar.");
    throw erro;
  }
  return { valor, recebedor, pagador };
}

async function pagarComPix(codigo, corpo, usuario) {
  const c = await abertaPorCodigo(codigo);
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha (ou use o rosto)." });
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  const { valor, recebedor } = await transferir(c, usuario.clienteId, "PIX", usuario);
  return { message: `Pago ${reaisTexto(valor)} para ${recebedor.nome_social || recebedor.nome_completo} com Pix.` };
}

// ------------------------------------------------------------ Face Pay (no celular de quem RECEBE)

async function pagarComRosto(idTexto, corpo, usuario) {
  const c = await cobrancaDoRecebedor(idTexto, usuario);
  if (c.status !== "ABERTA" || Number(c.vencida)) throw new ErroApi(400, "Essa cobrança não está mais aberta.");
  const cpf = somenteDigitos(corpo?.cpf);
  if (!cpfValido(cpf)) throw erroDeValidacao({ cpf: "CPF inválido." });
  const fotos = biometria.lerFotos(corpo, 2);
  const { cpf: cpfHash } = await internos.indices({ cpf });
  const quemPaga = await biometria.conferirPagadorNaLoja(cpfHash, fotos, textoParaCentavos(c.valor), usuario);
  const { valor, pagador } = await transferir(c, quemPaga.clienteId, "FACE", quemPaga);
  return { message: `Pago com o rosto: ${reaisTexto(valor)} de ${primeiroNome(pagador)}.`, charge: await detalhe(c.id, usuario) };
}

module.exports = { criar, detalhe, recentes, cancelar, consultarCodigo, pagarComCartao, pagarComPix, pagarComRosto };
