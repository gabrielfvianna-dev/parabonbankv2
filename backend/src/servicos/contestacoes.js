// Contexto (anotação) e contestação das saídas: movimentações da conta e compras do cartão.
//
// Contexto: etiqueta + anotação curta em qualquer movimentação ou compra sua. A anotação vai CIFRADA
//   e aparece no extrato e na fatura (e entra na busca do extrato).
// Contestação: reclamação de uma saída, com protocolo e prazo de resposta (regras em contestacao/regras.js).
//   - Pede a senha. Só uma contestação aberta por item.
//   - Compra no cartão "não reconheço": bloqueia o cartão NA HORA e dá crédito provisório na fatura.
//     Duplicada também ganha crédito provisório. Se o banco negar, o crédito volta para a fatura.
//   - Pix (MED) e boleto: se procedente, o dinheiro volta da conta de quem recebeu, até o saldo que ela tiver
//     (pode voltar só uma parte). Cobrança indevida do próprio banco: o banco devolve tudo.
//   - O relato da pessoa e a resposta do banco ficam CIFRADOS. Tudo fica na auditoria.
// Item de outra pessoa responde igual a item inexistente (404).

"use strict";

const { consultar, transacao } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { centavosParaTexto, textoParaCentavos, centavosParaReais, valorDoAppParaCentavos } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const { hoje } = require("../credito/regras");
const regrasFatura = require("../credito/fatura");
const regras = require("../contestacao/regras");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const movimentacao = require("./movimentacao");

const CAMPO_NOTA = "anotacao_nota";
const CAMPO_RELATO = "contestacao_relato";
const CAMPO_RESPOSTA = "contestacao_resposta";
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];

const STATUS_APP = { EM_ANALISE: "IN_REVIEW", PROCEDENTE: "APPROVED", PARCIAL: "PARTIAL", IMPROCEDENTE: "DENIED", CANCELADA: "CANCELED" };
const reaisTexto = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

async function seExistir(trabalho, vazio) {
  try {
    return await trabalho();
  } catch (erro) {
    if (SEM_TABELA.includes(erro.code)) return vazio;
    throw erro;
  }
}

async function novoProtocolo() {
  const bytes = await internos.bytesAleatorios();
  return `CTS-${hoje().replace(/-/g, "")}-${bytes.subarray(0, 3).toString("hex").toUpperCase()}`;
}

// ------------------------------------------------------------ o item (movimentação ou compra)

// Acha o item e confere que é do cliente. kind: TRANSACTION (conta) ou PURCHASE (cartão).
async function resolverItem(kind, idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Item não encontrado.");

  if (kind === "PURCHASE") {
    const [c] = await consultar(
      `SELECT id, cartao_id, cliente_id, valor, DATE_FORMAT(data_compra, '%Y-%m-%d') AS data, status
         FROM cartao_compra WHERE id = ? AND cliente_id = ?`,
      [id, usuario.clienteId],
    );
    if (!c) throw new ErroApi(404, "Compra não encontrada.");
    return {
      kind, id, tipoItem: "COMPRA_CARTAO", data: c.data, valor: textoParaCentavos(c.valor), saida: c.status === "APROVADA",
      cartaoId: Number(c.cartao_id), coluna: "compra_id",
    };
  }
  if (kind !== "TRANSACTION") throw new ErroApi(400, "Tipo de item inválido.");

  const conta = await contas.contaPrincipal(usuario.clienteId);
  const [t] = await consultar(
    `SELECT id, tipo, valor, DATE_FORMAT(data_hora, '%Y-%m-%d') AS data, saldo_anterior, saldo_posterior, conta_id
       FROM transacao WHERE id = ? AND conta_id = ?`,
    [id, conta.id],
  );
  if (!t) throw new ErroApi(404, "Movimentação não encontrada.");
  const item = {
    kind, id, tipoItem: t.tipo, data: t.data, valor: textoParaCentavos(t.valor),
    saida: textoParaCentavos(t.saldo_posterior) < textoParaCentavos(t.saldo_anterior),
    contaId: Number(t.conta_id), coluna: "transacao_id",
  };
  // Para devolver o dinheiro depois: de onde ele foi (conta de quem recebeu o Pix ou o boleto).
  if (t.tipo === "PIX_ENVIADO") {
    const [p] = await consultar("SELECT conta_destino_id FROM pix WHERE transacao_origem_id = ?", [t.id]);
    item.contaDestino = p ? Number(p.conta_destino_id) : null;
  }
  if (t.tipo === "PAGAMENTO" || t.tipo === "COBRANCA_PAGA") {
    const [b] = await seExistir(() => consultar(
      "SELECT emissor_conta_id, parcela_emprestimo_id FROM cobranca WHERE transacao_pagador_id = ?", [t.id],
    ), []);
    item.contaDestino = b?.emissor_conta_id ? Number(b.emissor_conta_id) : null;
    item.deParcela = Boolean(b?.parcela_emprestimo_id);
  }
  return item;
}

// ------------------------------------------------------------ contexto (etiqueta + anotação)

async function salvarContexto(corpo, usuario) {
  const item = await resolverItem(corpo?.kind, corpo?.id, usuario);
  const ctx = regras.validarContexto({ etiqueta: corpo?.tag, nota: corpo?.note });
  if (ctx.erros) throw erroDeValidacao(ctx.erros);
  const [cifrada] = ctx.nota ? await internos.protegerLote(CAMPO_NOTA, [ctx.nota]) : [null];
  await consultar(
    `INSERT INTO anotacao (cliente_id, ${item.coluna}, etiqueta, nota_cifrada) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE etiqueta = VALUES(etiqueta), nota_cifrada = VALUES(nota_cifrada)`,
    [usuario.clienteId, item.id, ctx.etiqueta, cifrada],
  );
  return {
    message: ctx.etiqueta || ctx.nota ? "Contexto salvo." : "Contexto apagado.",
    context: { tag: ctx.etiqueta, tagName: ctx.etiqueta ? regras.ETIQUETAS[ctx.etiqueta] : null, note: ctx.nota },
  };
}

// Contexto e contestação de uma lista de itens (para o extrato e a fatura). Sem a migração 015: nada.
async function infoDosItens(coluna, ids, clienteId) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const [anotacoes, contestacoes] = await Promise.all([
    seExistir(() => consultar(
      `SELECT ${coluna} AS item, etiqueta, nota_cifrada FROM anotacao WHERE cliente_id = ? AND ${coluna} IN (?)`,
      [clienteId, ids],
    ), []),
    seExistir(() => consultar(
      `SELECT ${coluna} AS item, protocolo, status FROM contestacao WHERE cliente_id = ? AND ${coluna} IN (?) ORDER BY id`,
      [clienteId, ids],
    ), []),
  ]);
  const notas = await internos.abrirLote(CAMPO_NOTA, anotacoes.map((a) => a.nota_cifrada));
  anotacoes.forEach((a, i) => {
    mapa.set(Number(a.item), {
      context: { tag: a.etiqueta, tagName: a.etiqueta ? regras.ETIQUETAS[a.etiqueta] : null, note: notas[i] },
    });
  });
  for (const c of contestacoes) {
    const atual = mapa.get(Number(c.item)) || {};
    // Fica a mais recente (a lista vem em ordem de criação).
    mapa.set(Number(c.item), { ...atual, dispute: { protocol: c.protocolo, status: STATUS_APP[c.status] } });
  }
  return mapa;
}

// Dá para contestar? (para o app mostrar o botão). item = o que o extrato/fatura já tem em mãos.
function podeContestar(item, hojeIso) {
  return regras.elegibilidade(item, hojeIso).pode;
}

// ------------------------------------------------------------ contestação

// Motivos, prazo e valor máximo para um item (o app monta o formulário com isso).
async function opcoes(query, usuario) {
  const item = await resolverItem(query.kind, query.id, usuario);
  const eleg = regras.elegibilidade({ tipo: item.tipoItem, data: item.data, saida: item.saida, deParcela: item.deParcela }, hoje());
  const [aberta] = await seExistir(() => consultar(
    `SELECT protocolo FROM contestacao WHERE ${item.coluna} = ? AND status = 'EM_ANALISE' LIMIT 1`, [item.id],
  ), []);
  if (!eleg.pode || aberta) {
    return { eligible: false, reason: aberta ? `Já existe a contestação ${aberta.protocolo} em análise.` : eleg.motivo };
  }
  return {
    eligible: true,
    type: eleg.tipo,
    typeName: eleg.regra.nome,
    deadline: formatar.data(eleg.ate),
    responseDays: eleg.regra.respostaDias,
    maxAmount: centavosParaReais(item.valor),
    reasons: Object.entries(eleg.regra.motivos).map(([code, m]) => ({
      code,
      name: m.nome,
      blocksCard: Boolean(m.bloqueiaCartao),
      provisionalCredit: Boolean(m.provisorio),
    })),
  };
}

async function abrir(corpo, usuario) {
  const item = await resolverItem(corpo?.kind, corpo?.id, usuario);
  const hojeIso = hoje();
  const eleg = regras.elegibilidade({ tipo: item.tipoItem, data: item.data, saida: item.saida, deParcela: item.deParcela }, hojeIso);
  if (!eleg.pode) throw new ErroApi(400, eleg.motivo);

  const centavos = corpo?.amount === undefined || corpo?.amount === "" ? item.valor : valorDoAppParaCentavos(corpo.amount);
  const pedido = regras.validarPedido({
    tipo: eleg.tipo, motivo: corpo?.reason, relato: corpo?.description, valorCentavos: centavos, maximoCentavos: item.valor,
  });
  if (pedido.erros) throw erroDeValidacao(pedido.erros);
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha." });
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const protocolo = await novoProtocolo();
  const provisorio = item.kind === "PURCHASE" && pedido.infoMotivo.provisorio;
  const [[relato], [descCredito]] = await Promise.all([
    internos.protegerLote(CAMPO_RELATO, [pedido.relato]),
    provisorio
      ? internos.protegerLote(require("./faturas").CAMPO_LINHA, [`Crédito provisório - contestação ${protocolo}`])
      : Promise.resolve([null]),
  ]);

  const id = await transacao(async (sql) => {
    // Trava o cliente: duas contestações do mesmo item ao mesmo tempo não passam.
    await require("./faturas").travarCliente(sql, usuario.clienteId);
    const [aberta] = await sql(`SELECT protocolo FROM contestacao WHERE ${item.coluna} = ? AND status = 'EM_ANALISE'`, [item.id]);
    if (aberta) throw new ErroApi(400, `Já existe a contestação ${aberta.protocolo} em análise.`);

    let bloqueou = false;
    if (item.kind === "PURCHASE" && pedido.infoMotivo.bloqueiaCartao) {
      // Possível fraude: o cartão é bloqueado na hora (a empresa/dono desbloqueia depois, se quiser).
      const r = await sql(
        "UPDATE cartao_emitido SET status = 'BLOQUEADO', bloqueado_por = 'DONO' WHERE id = ? AND status IN ('ATIVO','CADASTRADO')",
        [item.cartaoId],
      );
      bloqueou = r.affectedRows > 0;
    }
    const nova = await sql(
      `INSERT INTO contestacao (protocolo, cliente_id, tipo, ${item.coluna}, motivo, relato_cifrado, valor, credito_provisorio,
                                cartao_bloqueado, prazo_resposta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [protocolo, usuario.clienteId, eleg.tipo, item.id, pedido.motivo, relato, centavosParaTexto(pedido.valor),
        provisorio ? centavosParaTexto(pedido.valor) : null, bloqueou ? 1 : 0, regras.prazoResposta(eleg.tipo, hojeIso)],
    );
    if (provisorio) await lancarNaFatura(sql, usuario.clienteId, "CREDITO_PROVISORIO", -pedido.valor, descCredito);
    await auditoria.registrar({ acao: "CONTESTACAO_ABRIR", entidade: "contestacao", entidadeId: nova.insertId, resultado: "SUCESSO", usuario }, sql);
    return nova.insertId;
  });

  const partes = [`Contestação ${protocolo} aberta. Resposta em até ${eleg.regra.respostaDias} dias.`];
  if (provisorio) partes.push(`Demos ${reaisTexto(pedido.valor)} de crédito provisório na sua fatura.`);
  if (item.kind === "PURCHASE" && pedido.infoMotivo.bloqueiaCartao) partes.push("Por segurança, o cartão foi bloqueado.");
  return { message: partes.join(" "), dispute: await detalhe(id, usuario) };
}

// Lança crédito/débito na fatura da vez do cliente (a que está recebendo compras hoje).
async function lancarNaFatura(sql, clienteId, tipo, centavos, descricaoCifrada) {
  const faturas = require("./faturas"); // aqui para não criar ciclo na carga
  const dia = await faturas.diaDeVencimento(clienteId, sql);
  const conta = await contas.contaPrincipal(clienteId);
  const fatura = await faturas.garantirFatura(sql, {
    clienteId, contaId: conta.id, referencia: regrasFatura.referenciaDaCompra(hoje(), dia), dia,
  });
  await sql(
    "INSERT INTO fatura_lancamento (fatura_id, tipo, descricao_cifrada, valor, data) VALUES (?, ?, ?, ?, CURDATE())",
    [fatura.id, tipo, descricaoCifrada, centavosParaTexto(centavos)],
  );
}

async function contestacaoDoCliente(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Contestação não encontrada.");
  const [c] = await consultar("SELECT * FROM contestacao WHERE id = ? AND cliente_id = ?", [id, usuario.clienteId]);
  if (!c) throw new ErroApi(404, "Contestação não encontrada.");
  return c;
}

function contestacaoParaApp(c, relato, resposta) {
  const regra = regras.TIPOS[c.tipo];
  return {
    id: Number(c.id),
    protocol: c.protocolo,
    type: c.tipo,
    typeName: regra.nome,
    reason: regra.motivos[c.motivo]?.nome || c.motivo,
    description: relato,
    amount: formatar.reais(c.valor),
    provisionalCredit: formatar.reais(c.credito_provisorio),
    cardBlocked: Boolean(Number(c.cartao_bloqueado)),
    status: STATUS_APP[c.status],
    refunded: formatar.reais(c.valor_devolvido),
    answer: resposta || null,
    deadline: formatar.data(c.prazo_resposta),
    createdAt: formatar.dataHora(c.criada_em),
    decidedAt: formatar.dataHora(c.decidida_em),
    item: { kind: c.compra_id ? "PURCHASE" : "TRANSACTION", id: Number(c.compra_id || c.transacao_id) },
  };
}

async function detalhe(idTexto, usuario) {
  const c = await contestacaoDoCliente(idTexto, usuario);
  const [[relato], [resposta]] = await Promise.all([
    internos.abrirLote(CAMPO_RELATO, [c.relato_cifrado]),
    internos.abrirLote(CAMPO_RESPOSTA, [c.resposta_cifrada]),
  ]);
  return contestacaoParaApp(c, relato, resposta);
}

async function listar(usuario) {
  const linhas = await seExistir(() => consultar(
    "SELECT * FROM contestacao WHERE cliente_id = ? ORDER BY id DESC LIMIT 100", [usuario.clienteId],
  ), []);
  const [relatos, respostas] = await Promise.all([
    internos.abrirLote(CAMPO_RELATO, linhas.map((l) => l.relato_cifrado)),
    internos.abrirLote(CAMPO_RESPOSTA, linhas.map((l) => l.resposta_cifrada)),
  ]);
  return {
    disputes: linhas.map((l, i) => contestacaoParaApp(l, relatos[i], respostas[i])),
    open: linhas.filter((l) => l.status === "EM_ANALISE").length,
  };
}

// A pessoa desiste (só enquanto está em análise). Crédito provisório volta para a fatura.
async function cancelar(idTexto, usuario) {
  const c = await contestacaoDoCliente(idTexto, usuario);
  if (c.status !== "EM_ANALISE") throw new ErroApi(400, "Só dá para cancelar contestação em análise.");
  const [desc] = c.credito_provisorio
    ? await internos.protegerLote(require("./faturas").CAMPO_LINHA, [`Crédito provisório devolvido - ${c.protocolo} cancelada`])
    : [null];
  await transacao(async (sql) => {
    const [atual] = await sql("SELECT status FROM contestacao WHERE id = ? FOR UPDATE", [c.id]);
    if (atual.status !== "EM_ANALISE") throw new ErroApi(400, "Só dá para cancelar contestação em análise.");
    if (c.credito_provisorio) await lancarNaFatura(sql, usuario.clienteId, "CREDITO_REVERTIDO", textoParaCentavos(c.credito_provisorio), desc);
    await sql("UPDATE contestacao SET status = 'CANCELADA', decidida_em = NOW() WHERE id = ?", [c.id]);
    await auditoria.registrar({ acao: "CONTESTACAO_CANCELAR", entidade: "contestacao", entidadeId: c.id, resultado: "SUCESSO", usuario }, sql);
  });
  return { message: `Contestação ${c.protocolo} cancelada.` };
}

// Decisão do banco (no app de teste fica em /api/dev; em produção seria a equipe de disputas).
async function decidir(idTexto, aprovar, usuario) {
  const c = await contestacaoDoCliente(idTexto, usuario);
  if (c.status !== "EM_ANALISE") throw new ErroApi(400, "Esta contestação já foi decidida.");
  const valor = textoParaCentavos(c.valor);
  const faturas = require("./faturas");

  // Dados para devolver dinheiro na conta (Pix, boleto, cobrança do banco).
  let item = null;
  if (c.transacao_id) item = await resolverItem("TRANSACTION", c.transacao_id, usuario);

  const textos = aprovar
    ? [`Devolução por contestação ${c.protocolo}`, `Devolução cobrada por contestação ${c.protocolo}`, `Estorno da contestação ${c.protocolo}`]
    : [`Crédito provisório revertido - ${c.protocolo} improcedente`];
  const [descricoes, linhaFatura] = await Promise.all([
    movimentacao.cifrarDescricoes(textos.slice(0, 2)),
    internos.protegerLote(faturas.CAMPO_LINHA, [aprovar ? textos[2] : textos[0]]),
  ]);

  const resultado = await transacao(async (sql) => {
    const [atual] = await sql("SELECT status FROM contestacao WHERE id = ? FOR UPDATE", [c.id]);
    if (atual.status !== "EM_ANALISE") throw new ErroApi(400, "Esta contestação já foi decidida.");

    if (!aprovar) {
      if (c.credito_provisorio) await lancarNaFatura(sql, c.cliente_id, "CREDITO_REVERTIDO", textoParaCentavos(c.credito_provisorio), linhaFatura[0]);
      return { status: "IMPROCEDENTE", devolvido: 0, resposta: "Analisamos e não encontramos irregularidade nesta cobrança." };
    }

    if (c.compra_id) {
      // Cartão: o crédito provisório vira definitivo; sem provisório, entra o estorno agora.
      if (!c.credito_provisorio) await lancarNaFatura(sql, c.cliente_id, "ESTORNO", -valor, linhaFatura[0]);
      const [compra] = await sql("SELECT valor FROM cartao_compra WHERE id = ?", [c.compra_id]);
      if (textoParaCentavos(compra.valor) === valor) await sql("UPDATE cartao_compra SET status = 'ESTORNADA' WHERE id = ?", [c.compra_id]);
      return { status: "PROCEDENTE", devolvido: valor, resposta: "Contestação aceita. O valor ficou como crédito definitivo na sua fatura." };
    }

    // Conta: devolve da conta de quem recebeu (Pix/boleto), até o saldo dela; cobrança do banco, o banco devolve tudo.
    const ids = [item.contaId, ...(item.contaDestino ? [item.contaDestino] : [])];
    const travadas = await movimentacao.travarContas(sql, ids);
    const minha = travadas[item.contaId];
    let devolver = valor;
    if (item.contaDestino) {
      const deQuemRecebeu = travadas[item.contaDestino];
      devolver = Math.min(valor, Math.max(0, deQuemRecebeu.saldo));
      if (devolver > 0) {
        await movimentacao.lancar(sql, deQuemRecebeu, {
          sentido: -1, centavos: devolver, tipo: "CONTESTACAO_DEBITO", descricaoCifrada: descricoes[1], identificador: `${c.protocolo}-D`,
        });
      }
    }
    if (devolver > 0) {
      await movimentacao.lancar(sql, minha, {
        sentido: 1, centavos: devolver, tipo: "CONTESTACAO_DEVOLUCAO", descricaoCifrada: descricoes[0], identificador: `${c.protocolo}-C`,
      });
    }
    return {
      status: devolver === valor ? "PROCEDENTE" : "PARCIAL",
      devolvido: devolver,
      resposta: devolver === valor
        ? "Contestação aceita. O valor voltou para a sua conta."
        : devolver > 0
          ? `Contestação aceita. Recuperamos ${reaisTexto(devolver)}: era o saldo que havia na conta de quem recebeu.`
          : "Contestação aceita, mas a conta de quem recebeu não tinha saldo para devolver.",
    };
  });

  const [resposta] = await internos.protegerLote(CAMPO_RESPOSTA, [resultado.resposta]);
  await consultar(
    "UPDATE contestacao SET status = ?, valor_devolvido = ?, resposta_cifrada = ?, decidida_em = NOW() WHERE id = ?",
    [resultado.status, centavosParaTexto(resultado.devolvido), resposta, c.id],
  );
  await auditoria.registrar({ acao: `CONTESTACAO_${resultado.status}`, entidade: "contestacao", entidadeId: c.id, resultado: "SUCESSO", usuario });
  return { message: resultado.resposta, status: STATUS_APP[resultado.status], refunded: centavosParaReais(resultado.devolvido) };
}

module.exports = {
  salvarContexto, infoDosItens, podeContestar, opcoes, abrir, listar, detalhe, cancelar, decidir, ETIQUETAS: regras.ETIQUETAS,
};
