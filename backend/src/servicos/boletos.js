// Boletos entre clientes do Parabon Bank.
//
// COBRAR (emitir): Y gera um boleto para o CPF ou CNPJ de X, com valor, vencimento e descrição.
//   Sai a linha digitável (47 números) e o código de barras (44), no padrão FEBRABAN.
// PAGAR: quem tem a linha digitável digita ou cola no app, confere beneficiário e valor
//   e paga com a senha. O boleto também aparece na lista de X ("boletos no seu nome").
//
// Segurança:
//   - O valor e o vencimento estão DENTRO do código (com dígitos verificadores) e também no banco;
//     na hora de pagar vale o do banco. Ninguém muda o valor depois de emitido.
//   - O pagador é encontrado pelo índice cego do CPF/CNPJ (feito pela criptografia).
//   - A descrição fica cifrada (campo "cobranca_descricao").
//   - Pagar trava o boleto e as duas contas: não dá para pagar duas vezes.
//   - X pode recusar um boleto emitido para ele (assim ninguém suja o histórico de outra pessoa
//     emitindo boletos falsos); Y pode cancelar enquanto não for pago.

"use strict";

const { consultar, transacao } = require("../db");
const { config } = require("../config");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { centavosParaTexto, centavosParaReais, textoParaCentavos, valorDoAppParaCentavos } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const boleto = require("../utils/boleto");
const { cpfValido, cnpjValido, normalizarCnpj, somenteDigitos } = require("../validacoes/pix");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const clientes = require("./clientes");
const movimentacao = require("./movimentacao");
const credito = require("./credito");

const CAMPO_DESCRICAO = "cobranca_descricao";
const MAXIMO_PENDENTES = 50; // boletos em aberto por quem emite

// "DD-MM-AAAA" -> "AAAA-MM-DD", só se a data existir, for de hoje em diante e até 1 ano.
function vencimentoValido(texto) {
  const partes = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(texto || ""));
  if (!partes) return null;
  const [, dia, mes, ano] = partes.map(Number);
  const data = new Date(ano, mes - 1, dia);
  if (data.getFullYear() !== ano || data.getMonth() !== mes - 1 || data.getDate() !== dia) return null;
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const umAno = new Date(hoje);
  umAno.setFullYear(hoje.getFullYear() + 1);
  if (data < hoje || data > umAno) return null;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

// Código curto ("BOL...") e nosso número: ver utils/boleto.js.
const { gerarCodigo, campoLivre } = boleto;

// Encontra o cliente pelo CPF ou CNPJ (índice cego): nunca guardamos nem buscamos o número em texto.
async function clientePorDocumento(documento) {
  const texto = String(documento ?? "").trim();
  let campo;
  let valor;
  if (/^[\d.\s-]+$/.test(texto) && cpfValido(texto)) {
    campo = "cpf";
    valor = somenteDigitos(texto);
  } else if (cnpjValido(texto)) {
    campo = "cnpj";
    valor = normalizarCnpj(texto);
  } else {
    return { erro: "Informe um CPF ou CNPJ válido de quem vai pagar." };
  }
  const indices = await internos.indices({ [campo]: valor });
  const [linha] = await consultar(
    `SELECT id, nome_completo, nome_social, status FROM cliente WHERE ${campo === "cpf" ? "cpf_hash" : "cnpj_hash"} = ?`,
    [indices[campo]],
  );
  return { cliente: linha || null };
}

const nomeDe = (linha) => linha.nome_social || linha.nome_completo;

// ------------------------------------------------------------ emitir (Cobrar)

async function emitir(corpo, usuario) {
  const erros = {};
  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (centavos === null || centavos <= 0) erros.amount = "Informe um valor maior que zero, com até 2 casas decimais.";
  else if (centavos > config.pix.valorMaximoCentavos) erros.amount = "O valor passa do máximo por boleto.";
  const vencimento = vencimentoValido(corpo?.dueDate);
  if (!vencimento) erros.dueDate = "Informe o vencimento (DD-MM-AAAA), de hoje até 1 ano.";
  const descricao = typeof corpo?.description === "string" ? corpo.description.trim() : "";
  if (descricao.length > 140) erros.description = "A descrição pode ter até 140 caracteres.";
  const { cliente: pagador, erro } = await clientePorDocumento(corpo?.payerDocument);
  if (erro) erros.payerDocument = erro;
  if (Object.keys(erros).length) throw erroDeValidacao(erros);

  if (!pagador || pagador.status !== "ATIVO") {
    throw new ErroApi(404, "Não encontramos cliente do Parabon Bank com esse CPF/CNPJ.");
  }
  if (Number(pagador.id) === Number(usuario.clienteId)) throw new ErroApi(400, "Você não pode emitir boleto para si mesmo.");

  const [{ pendentes }] = await consultar(
    "SELECT COUNT(*) AS pendentes FROM cobranca WHERE emissor_cliente_id = ? AND status = 'PENDENTE'",
    [usuario.clienteId],
  );
  if (Number(pendentes) >= MAXIMO_PENDENTES) {
    throw new ErroApi(400, `Você já tem ${MAXIMO_PENDENTES} boletos em aberto. Cancele algum antes.`);
  }

  const contaEmissor = await contas.contaPrincipal(usuario.clienteId);
  const [cifrada, bytes] = await Promise.all([
    descricao ? internos.protegerLote(CAMPO_DESCRICAO, [descricao]).then((l) => l[0]) : Promise.resolve(null),
    internos.bytesAleatorios(),
  ]);
  const codigo = gerarCodigo(bytes);
  const { codigoBarras, linhaDigitavel } = boleto.gerar({ centavos, vencimentoIso: vencimento, campoLivre: campoLivre(bytes.subarray(7)) });

  const resultado = await consultar(
    `INSERT INTO cobranca (codigo, codigo_barras, linha_digitavel, emissor_cliente_id, emissor_conta_id,
                           pagador_cliente_id, valor, descricao_cifrada, vencimento)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [codigo, codigoBarras, linhaDigitavel, usuario.clienteId, contaEmissor.id, pagador.id,
      centavosParaTexto(centavos), cifrada, vencimento],
  );
  await auditoria.registrar({ acao: "BOLETO_EMITIDO", entidade: "cobranca", entidadeId: resultado.insertId, resultado: "SUCESSO", usuario });

  return {
    message: `Boleto emitido para ${nomeDe(pagador)}. Envie a linha digitável para pagamento.`,
    boleto: {
      id: Number(resultado.insertId),
      code: codigo,
      digitableLine: boleto.formatarLinha(linhaDigitavel),
      barcode: codigoBarras,
      amount: centavosParaReais(centavos),
      dueDate: formatar.data(vencimento),
      payer: nomeDe(pagador),
      status: "PENDENTE",
    },
  };
}

// ------------------------------------------------------------ listar

const NOME_DO_BANCO = "Parabon Bank";

// Boleto de parcela de empréstimo (carnê): emitido pelo banco, ligado a uma parcela.
const ehDeParcela = (linha) => Boolean(linha.parcela_emprestimo_id);

// Valor a pagar hoje: no boleto de parcela vencido entram multa de 2% e mora de 1% ao mês.
function valorHoje(linha) {
  if (!ehDeParcela(linha) || linha.status !== "PENDENTE") return textoParaCentavos(linha.valor);
  return credito.valorDaParcelaHoje({ valor: linha.valor, dias_atraso: linha.dias_atraso }).total;
}

function boletoParaApp(linha, descricao, outro) {
  return {
    id: Number(linha.id),
    code: linha.codigo,
    digitableLine: boleto.formatarLinha(linha.linha_digitavel),
    amount: formatar.reais(linha.valor),
    amountDue: centavosParaReais(valorHoje(linha)), // com encargos, se for parcela vencida
    description: descricao || null,
    dueDate: formatar.data(linha.vencimento),
    status: linha.status,
    overdue: Boolean(Number(linha.vencida)),
    createdAt: formatar.dataHora(linha.criada_em),
    paidAt: formatar.dataHora(linha.paga_em),
    otherParty: outro,
    // Só no boleto de parcela: qual parcela é e se tem débito automático programado.
    installment: ehDeParcela(linha)
      ? {
          number: Number(linha.numero_parcela),
          total: Number(linha.quantidade_parcelas),
          product: credito.NOMES[linha.emprestimo_tipo] || "Empréstimo",
          automaticDebit: credito.DEBITO_AUTOMATICO.includes(linha.emprestimo_tipo),
        }
      : null,
  };
}

// Colunas da parcela (quando o boleto é de parcela).
const COLUNAS_PARCELA = `c.parcela_emprestimo_id, pe.numero_parcela, pe.emprestimo_id, em.quantidade_parcelas,
       em.tipo AS emprestimo_tipo, em.conta_id AS emprestimo_conta_id, pe.status AS parcela_status,
       GREATEST(DATEDIFF(CURDATE(), c.vencimento), 0) AS dias_atraso`;
const JUNTA_PARCELA = `LEFT JOIN parcela_emprestimo pe ON pe.id = c.parcela_emprestimo_id
       LEFT JOIN emprestimo em ON em.id = pe.emprestimo_id`;

// papel "pagar" = boletos emitidos no meu CPF/CNPJ; "emitidos" = os que eu emiti.
async function listar(papel, usuario) {
  const souPagador = papel !== "emitidos";
  // Para quem paga, os boletos de parcela aparecem quando vencem em até 40 dias (ou já venceram),
  // para a lista não encher com o carnê inteiro; o carnê completo fica na tela do empréstimo.
  const filtroCarne = souPagador
    ? `AND (c.parcela_emprestimo_id IS NULL OR (c.status <> 'CANCELADA' AND c.vencimento <= CURDATE() + INTERVAL 40 DAY))`
    : "";
  const linhas = await consultar(
    `SELECT c.id, c.codigo, c.linha_digitavel, c.valor, c.descricao_cifrada, c.vencimento, c.status,
            c.criada_em, c.paga_em, (c.status = 'PENDENTE' AND c.vencimento < CURDATE()) AS vencida,
            o.nome_completo, o.nome_social, ${COLUNAS_PARCELA}
       FROM cobranca c
       LEFT JOIN cliente o ON o.id = ${souPagador ? "c.emissor_cliente_id" : "c.pagador_cliente_id"}
       ${JUNTA_PARCELA}
      WHERE ${souPagador ? "c.pagador_cliente_id" : "c.emissor_cliente_id"} = ? AND c.linha_digitavel IS NOT NULL
            ${filtroCarne}
      ORDER BY c.status = 'PENDENTE' DESC, c.vencimento, c.id DESC
      LIMIT 100`,
    [usuario.clienteId],
  );
  const descricoes = await internos.abrirLote(CAMPO_DESCRICAO, linhas.map((l) => l.descricao_cifrada));
  return { boletos: linhas.map((l, i) => boletoParaApp(l, descricoes[i], l.nome_completo ? nomeDe(l) : NOME_DO_BANCO)) };
}

// ------------------------------------------------------------ consultar (antes de pagar)

async function buscarPorCodigo(texto) {
  const lido = boleto.lerCodigo(texto);
  if (lido.erro) throw new ErroApi(400, lido.erro);
  const [linha] = await consultar(
    `SELECT c.id, c.codigo, c.linha_digitavel, c.valor, c.descricao_cifrada, c.vencimento, c.status,
            c.criada_em, c.paga_em, c.emissor_cliente_id, c.emissor_conta_id, c.pagador_cliente_id,
            (c.status = 'PENDENTE' AND c.vencimento < CURDATE()) AS vencida,
            e.nome_completo AS emissor_nome, e.nome_social AS emissor_social,
            p.nome_completo AS pagador_nome, p.nome_social AS pagador_social, ${COLUNAS_PARCELA}
       FROM cobranca c
       LEFT JOIN cliente e ON e.id = c.emissor_cliente_id
       JOIN cliente p ON p.id = c.pagador_cliente_id
       ${JUNTA_PARCELA}
      WHERE c.codigo_barras = ?`,
    [lido.codigoBarras],
  );
  if (!linha) throw new ErroApi(404, "Boleto não encontrado. Confira o código.");
  // Quem recebe: o cliente que emitiu ou, no boleto de parcela, o próprio banco.
  linha.beneficiario = ehDeParcela(linha) ? NOME_DO_BANCO : linha.emissor_social || linha.emissor_nome;
  return linha;
}

async function consultarBoleto(corpo, usuario) {
  const linha = await buscarPorCodigo(corpo?.code);
  if (Number(linha.emissor_cliente_id) === Number(usuario.clienteId)) {
    throw new ErroApi(400, "Esse boleto foi emitido por você.");
  }
  const [descricao] = await internos.abrirLote(CAMPO_DESCRICAO, [linha.descricao_cifrada]);
  return {
    boleto: {
      ...boletoParaApp(linha, descricao, linha.beneficiario),
      beneficiary: linha.beneficiario,
      payer: linha.pagador_social || linha.pagador_nome,
      bankCode: boleto.BANCO,
    },
  };
}

// ------------------------------------------------------------ pagar

const pagando = new Set();

async function pagar(corpo, usuario) {
  const senha = typeof corpo?.password === "string" ? corpo.password : "";
  if (!senha) throw erroDeValidacao({ password: "Informe sua senha." });
  const linha = await buscarPorCodigo(corpo?.code);
  if (Number(linha.emissor_cliente_id) === Number(usuario.clienteId)) {
    throw new ErroApi(400, "Você não pode pagar um boleto emitido por você.");
  }
  if (linha.status !== "PENDENTE") {
    const situacao = { PAGA: "já foi pago", CANCELADA: "foi cancelado", RECUSADA: "foi recusado" }[linha.status];
    throw new ErroApi(400, `Esse boleto ${situacao || "não está em aberto"}.`);
  }

  if (pagando.has(usuario.clienteId)) throw new ErroApi(409, "Já existe um pagamento seu em andamento.");
  pagando.add(usuario.clienteId);
  try {
    await internos.confirmarSenha(usuario.usuarioId, senha);

    // Boleto de parcela: paga a parcela do empréstimo (com encargos, se venceu) e dá baixa no carnê.
    if (ehDeParcela(linha)) return await pagarBoletoDeParcela(linha, usuario);

    const contaPagador = await contas.contaPrincipal(usuario.clienteId);
    const pagador = await clientes.buscarLinha(usuario.clienteId);
    const beneficiario = linha.emissor_social || linha.emissor_nome;
    const [descDebito, descCredito] = await movimentacao.cifrarDescricoes([
      `Boleto pago a ${beneficiario}`,
      `Boleto recebido de ${nomeDe(pagador)}`,
    ]);
    const centavos = textoParaCentavos(linha.valor); // vale o valor do banco, nunca o do app

    await transacao(async (sql) => {
      // Trava o boleto: dois toques em "Pagar" não pagam duas vezes.
      const [atual] = await sql("SELECT status FROM cobranca WHERE id = ? FOR UPDATE", [linha.id]);
      if (atual.status !== "PENDENTE") throw new ErroApi(400, "Esse boleto não está mais em aberto.");
      const travadas = await movimentacao.travarContas(sql, [contaPagador.id, linha.emissor_conta_id]);
      const debitoId = await movimentacao.lancar(sql, travadas[Number(contaPagador.id)], {
        sentido: -1, centavos, tipo: "PAGAMENTO", descricaoCifrada: descDebito, identificador: `${linha.codigo}-D`,
      });
      const creditoId = await movimentacao.lancar(sql, travadas[Number(linha.emissor_conta_id)], {
        sentido: +1, centavos, tipo: "COBRANCA_RECEBIDA", descricaoCifrada: descCredito, identificador: `${linha.codigo}-C`,
      });
      await sql(
        `UPDATE cobranca SET status = 'PAGA', paga_em = NOW(), pagador_conta_id = ?,
                transacao_pagador_id = ?, transacao_emissor_id = ?
          WHERE id = ?`,
        [contaPagador.id, debitoId, creditoId, linha.id],
      );
      await auditoria.registrar({ acao: "BOLETO_PAGO", entidade: "cobranca", entidadeId: linha.id, resultado: "SUCESSO", usuario }, sql);
    });

    return { message: `Boleto pago a ${beneficiario}.`, amount: centavosParaReais(centavos) };
  } catch (erro) {
    await auditoria.registrarSemFalhar({ acao: "BOLETO_PAGO", entidade: "cobranca", entidadeId: linha.id, resultado: "FALHA", usuario });
    if (erro.message === "Saldo insuficiente.") throw new ErroApi(400, "Saldo insuficiente para pagar o boleto.");
    throw erro;
  } finally {
    pagando.delete(usuario.clienteId);
  }
}

// Paga o boleto de uma parcela (de qualquer pessoa: no boleto, qualquer um pode pagar).
async function pagarBoletoDeParcela(linha, usuario) {
  if (linha.parcela_status === "PAGA" || linha.parcela_status === "CANCELADA") {
    throw new ErroApi(400, "Essa parcela já está paga.");
  }
  const contaPagador = await contas.contaPrincipal(usuario.clienteId);
  const cobranca = credito.valorDaParcelaHoje({ valor: linha.valor, dias_atraso: linha.dias_atraso });
  const produto = (credito.NOMES[linha.emprestimo_tipo] || "empréstimo").toLowerCase();
  const [descricao] = await movimentacao.cifrarDescricoes([
    `Boleto da parcela ${linha.numero_parcela}/${linha.quantidade_parcelas} do ${produto}${cobranca.multa ? " (com encargos de atraso)" : ""}`,
  ]);
  await transacao(async (sql) => {
    const [atual] = await sql("SELECT status FROM cobranca WHERE id = ? FOR UPDATE", [linha.id]);
    if (atual.status !== "PENDENTE") throw new ErroApi(400, "Esse boleto não está mais em aberto.");
    const travadas = await movimentacao.travarContas(sql, [contaPagador.id]);
    await credito.liquidarParcela(sql, {
      parcela: { id: linha.parcela_emprestimo_id, emprestimo_id: linha.emprestimo_id },
      conta: travadas[Number(contaPagador.id)], cobranca, descricaoCifrada: descricao, usuario,
      acao: "BOLETO_PARCELA_PAGO",
    });
  });
  return {
    message: cobranca.multa
      ? `Parcela ${linha.numero_parcela} paga ao ${NOME_DO_BANCO}, com multa e juros de atraso.`
      : `Parcela ${linha.numero_parcela} paga ao ${NOME_DO_BANCO}.`,
    amount: centavosParaReais(cobranca.total),
  };
}

// ------------------------------------------------------------ recusar e cancelar

async function mudarStatus(idTexto, usuario, { coluna, novoStatus, acao, mensagem }) {
  if (!/^\d{1,18}$/.test(String(idTexto)) || Number(idTexto) <= 0) throw new ErroApi(404, "Boleto não encontrado.");
  const id = Number(idTexto);
  const resultado = await consultar(
    // Boleto de parcela (do banco) não se recusa nem se cancela.
    `UPDATE cobranca SET status = ? WHERE id = ? AND ${coluna} = ? AND status = 'PENDENTE'
        AND parcela_emprestimo_id IS NULL`,
    [novoStatus, id, usuario.clienteId],
  );
  if (!resultado.affectedRows) throw new ErroApi(404, "Boleto não encontrado ou já encerrado.");
  await auditoria.registrar({ acao, entidade: "cobranca", entidadeId: id, resultado: "SUCESSO", usuario });
  return { message: mensagem };
}

// A coluna é escolhida aqui, nunca pelo app: só o pagador recusa e só o emissor cancela.
const recusar = (id, usuario) => mudarStatus(id, usuario, {
  coluna: "pagador_cliente_id", novoStatus: "RECUSADA", acao: "BOLETO_RECUSADO", mensagem: "Boleto recusado.",
});
const cancelar = (id, usuario) => mudarStatus(id, usuario, {
  coluna: "emissor_cliente_id", novoStatus: "CANCELADA", acao: "BOLETO_CANCELADO", mensagem: "Boleto cancelado.",
});

module.exports = { emitir, listar, consultarBoleto, pagar, recusar, cancelar, vencimentoValido, gerarCodigo };
