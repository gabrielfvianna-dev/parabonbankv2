// Extrato completo da conta, o resumo "Para usar / Usado" e o comprovante de cada movimentação.
//
// O que o extrato entrega (tudo calculado aqui, a tela só mostra):
//   - período livre (até 1 ano) ou atalhos; filtros por entrada/saída, categoria, texto e faixa de valor;
//   - saldo no início e no fim do período, total de entradas e de saídas, resultado;
//   - totais por categoria (Pix, boletos, cartão, empréstimos, seguros, depósitos, outros);
//   - movimentações agrupadas por dia, com o saldo ao fim de cada dia;
//   - maior entrada, maior saída e quantidade.
// Contexto e contestação: cada movimentação vem com a etiqueta/anotação da pessoa (busca e filtro
// por etiqueta incluídos) e, se houver, a contestação aberta. As que podem ser contestadas vêm marcadas.
// Segurança: só a conta do próprio cliente; as descrições (com nomes de pessoas) estão cifradas e são
// abertas aqui só para responder ao dono. A busca por texto acontece DEPOIS de abrir (nunca no SQL).

"use strict";

const { consultar } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { textoParaCentavos, centavosParaReais } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const { hoje } = require("../credito/regras");
const contas = require("./contas");
const movimentacao = require("./movimentacao");
const contestacoes = require("./contestacoes");

const MAXIMO_DIAS = 366;
const MAXIMO_LINHAS = 3000;

// Categoria de cada tipo de movimentação.
const CATEGORIA_DO_TIPO = {
  PIX_ENVIADO: "PIX", PIX_RECEBIDO: "PIX",
  PAGAMENTO: "BOLETO", COBRANCA_PAGA: "BOLETO", COBRANCA_RECEBIDA: "BOLETO",
  FATURA_PAGAMENTO: "CARTAO",
  PAGAMENTO_PRESENCIAL: "OUTROS", VENDA_RECEBIDA: "OUTROS",
  EMPRESTIMO_CREDITO: "EMPRESTIMO", EMPRESTIMO_PARCELA: "EMPRESTIMO", EMPRESTIMO_QUITACAO: "EMPRESTIMO", EMPRESTIMO_DEVOLUCAO: "EMPRESTIMO",
  SEGURO_PREMIO: "SEGURO", SEGURO_ESTORNO: "SEGURO", SEGURO_INDENIZACAO: "SEGURO",
  DEPOSITO: "DEPOSITO", RENDIMENTO: "DEPOSITO", ESTORNO: "DEPOSITO",
};
const CATEGORIAS = ["PIX", "BOLETO", "CARTAO", "EMPRESTIMO", "SEGURO", "DEPOSITO", "OUTROS"];
const NOME_CATEGORIA = {
  PIX: "Pix", BOLETO: "Boletos", CARTAO: "Cartão", EMPRESTIMO: "Empréstimos", SEGURO: "Seguros", DEPOSITO: "Depósitos", OUTROS: "Outros",
};

// Nome de cada tipo, do jeito que aparece no extrato.
const TITULOS = {
  DEPOSITO: "Depósito recebido", PIX_RECEBIDO: "Pix recebido", PIX_ENVIADO: "Pix enviado", PAGAMENTO: "Boleto pago",
  COBRANCA_PAGA: "Boleto pago", COBRANCA_RECEBIDA: "Boleto recebido", EMPRESTIMO_CREDITO: "Empréstimo recebido",
  EMPRESTIMO_PARCELA: "Parcela de empréstimo", EMPRESTIMO_QUITACAO: "Quitação de empréstimo",
  EMPRESTIMO_DEVOLUCAO: "Devolução de empréstimo", CONTESTACAO_DEVOLUCAO: "Devolução por contestação",
  CONTESTACAO_DEBITO: "Devolução cobrada (contestação)", PAGAMENTO_PRESENCIAL: "Pagamento na maquininha",
  VENDA_RECEBIDA: "Venda na maquininha", SEGURO_PREMIO: "Mensalidade do seguro", SEGURO_ESTORNO: "Devolução do seguro",
  SEGURO_INDENIZACAO: "Indenização do seguro", FATURA_PAGAMENTO: "Pagamento da fatura", ESTORNO: "Estorno",
  RENDIMENTO: "Rendimento", TARIFA: "Tarifa", SAQUE: "Saque", TED: "TED", DOC: "DOC", TRANSFERENCIA: "Transferência",
};

const dataIsoDe = (texto) => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(texto ?? "").trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00`)) ? null : iso;
};
const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const semAcento = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Lê e confere os filtros (vindos da URL ou do corpo).
function lerFiltros(q = {}) {
  const erros = {};
  const ate = q.to ? dataIsoDe(q.to) : hoje();
  const de = q.from ? dataIsoDe(q.from) : somarDias(ate || hoje(), -29);
  if (!de) erros.from = "Data inicial no formato DD-MM-AAAA.";
  if (!ate) erros.to = "Data final no formato DD-MM-AAAA.";
  if (de && ate) {
    if (de > ate) erros.from = "A data inicial vem depois da final.";
    else if ((Date.parse(ate) - Date.parse(de)) / 86400000 > MAXIMO_DIAS) erros.from = "Escolha um período de até 1 ano.";
  }
  const sentido = ["IN", "OUT"].includes(q.direction) ? q.direction : "ALL";
  const categorias = String(q.categories || "").split(",").filter((c) => CATEGORIAS.includes(c));
  const busca = semAcento(String(q.search || "").trim()).slice(0, 60);
  const minimo = q.min !== undefined && q.min !== "" ? Math.round(Number(String(q.min).replace(",", ".")) * 100) : null;
  const maximo = q.max !== undefined && q.max !== "" ? Math.round(Number(String(q.max).replace(",", ".")) * 100) : null;
  if (minimo !== null && !Number.isFinite(minimo)) erros.min = "Valor mínimo inválido.";
  if (maximo !== null && !Number.isFinite(maximo)) erros.max = "Valor máximo inválido.";
  const ordem = q.order === "OLDEST" ? "OLDEST" : "NEWEST";
  const etiquetas = String(q.tags || "").split(",").filter((t) => contestacoes.ETIQUETAS[t]);
  if (Object.keys(erros).length) throw erroDeValidacao(erros);
  return { de, ate, sentido, categorias, busca, minimo, maximo, ordem, etiquetas };
}

// Movimentação pronta para o app (o sentido vem da variação do saldo: não dá para errar o sinal).
function linhaParaApp(l, descricao) {
  const variacao = textoParaCentavos(l.saldo_posterior) - textoParaCentavos(l.saldo_anterior);
  const categoria = CATEGORIA_DO_TIPO[l.tipo] || "OUTROS";
  return {
    id: Number(l.id),
    type: l.tipo,
    title: TITULOS[l.tipo] || String(l.tipo).replace(/_/g, " ").toLowerCase(),
    description: descricao || "",
    category: categoria,
    categoryName: NOME_CATEGORIA[categoria],
    direction: variacao >= 0 ? "IN" : "OUT",
    amount: formatar.reais(l.valor),
    balanceAfter: formatar.reais(l.saldo_posterior),
    dateTime: formatar.dataHora(l.data_hora),
    day: String(l.data_hora).slice(0, 10),
    status: l.status,
    identifier: l.identificador,
    _centavos: textoParaCentavos(l.valor),
    _variacao: variacao,
  };
}

async function montar(usuario, filtrosBrutos) {
  const f = lerFiltros(filtrosBrutos);
  const conta = await contas.contaPrincipal(usuario.clienteId);

  const [linhas, [depois]] = await Promise.all([
    consultar(
      `SELECT id, tipo, valor, descricao, descricao_cifrada, data_hora, saldo_anterior, saldo_posterior, status, identificador
         FROM transacao WHERE conta_id = ? AND data_hora >= ? AND data_hora < ?
        ORDER BY data_hora, id LIMIT ?`,
      [conta.id, `${f.de} 00:00:00`, `${somarDias(f.ate, 1)} 00:00:00`, MAXIMO_LINHAS],
    ),
    // Saldo no começo = saldo de hoje - tudo que mudou desde o início do período.
    consultar(
      "SELECT COALESCE(SUM(saldo_posterior - saldo_anterior), 0) AS mudou FROM transacao WHERE conta_id = ? AND data_hora >= ?",
      [conta.id, `${f.de} 00:00:00`],
    ),
  ]);
  const abertas = await movimentacao.abrirDescricoes(linhas);
  // Contexto (etiqueta + anotação) e contestação de cada movimentação, numa ida só.
  const info = await contestacoes.infoDosItens("transacao_id", linhas.map((l) => Number(l.id)), usuario.clienteId);
  const hojeIso = hoje();
  const todas = abertas.map((l) => {
    const base = linhaParaApp(l, l.descricao);
    const extra = info.get(Number(l.id)) || {};
    return {
      ...base,
      context: extra.context || null,
      dispute: extra.dispute || null,
      canDispute: (!extra.dispute || extra.dispute.status !== "IN_REVIEW")
        && contestacoes.podeContestar({ tipo: l.tipo, data: base.day, saida: base.direction === "OUT" }, hojeIso),
    };
  });

  const saldoInicial = textoParaCentavos(conta.saldo) - textoParaCentavos(depois.mudou);
  const saldoFinal = saldoInicial + todas.reduce((s, t) => s + t._variacao, 0);

  // Resumo do período (sem os filtros de lista: é a foto da conta).
  const entradas = todas.filter((t) => t.direction === "IN").reduce((s, t) => s + t._centavos, 0);
  const saidas = todas.filter((t) => t.direction === "OUT").reduce((s, t) => s + t._centavos, 0);
  const porCategoria = CATEGORIAS.map((c) => {
    const daCategoria = todas.filter((t) => t.category === c);
    return {
      category: c,
      name: NOME_CATEGORIA[c],
      in: centavosParaReais(daCategoria.filter((t) => t.direction === "IN").reduce((s, t) => s + t._centavos, 0)),
      out: centavosParaReais(daCategoria.filter((t) => t.direction === "OUT").reduce((s, t) => s + t._centavos, 0)),
      count: daCategoria.length,
    };
  }).filter((c) => c.count > 0);

  // Saldo ao fim de cada dia (da lista completa, em ordem do tempo).
  const fimDoDia = {};
  for (const t of todas) fimDoDia[t.day] = t.balanceAfter;

  // Agora os filtros da lista.
  let lista = todas.filter((t) =>
    (f.sentido === "ALL" || t.direction === f.sentido)
    && (!f.categorias.length || f.categorias.includes(t.category))
    && (f.minimo === null || t._centavos >= f.minimo)
    && (f.maximo === null || t._centavos <= f.maximo)
    && (!f.etiquetas.length || (t.context && f.etiquetas.includes(t.context.tag)))
    && (!f.busca || semAcento(`${t.title} ${t.description} ${t.identifier || ""} ${t.context?.note || ""} ${t.context?.tagName || ""}`).includes(f.busca)));
  if (f.ordem === "NEWEST") lista = lista.reverse();

  const dias = [];
  for (const t of lista) {
    let grupo = dias[dias.length - 1];
    if (!grupo || grupo.day !== t.day) {
      grupo = { day: t.day, date: formatar.data(t.day), endBalance: fimDoDia[t.day], in: 0, out: 0, items: [] };
      dias.push(grupo);
    }
    if (t.direction === "IN") grupo.in += t._centavos; else grupo.out += t._centavos;
    const { _centavos, _variacao, ...publico } = t;
    grupo.items.push(publico);
  }
  dias.forEach((g) => { g.in = centavosParaReais(g.in); g.out = centavosParaReais(g.out); });

  const maior = (sentido) => {
    const x = todas.filter((t) => t.direction === sentido).sort((a, b) => b._centavos - a._centavos)[0];
    return x ? { title: x.title, description: x.description, amount: x.amount, dateTime: x.dateTime } : null;
  };
  const filtradasEntradas = lista.filter((t) => t.direction === "IN").reduce((s, t) => s + t._centavos, 0);
  const filtradasSaidas = lista.filter((t) => t.direction === "OUT").reduce((s, t) => s + t._centavos, 0);

  return {
    account: {
      agency: conta.codigo_agencia,
      number: `${conta.numero_conta}-${conta.digito}`,
      type: conta.tipo_conta,
    },
    period: { from: formatar.data(f.de), to: formatar.data(f.ate), days: Math.round((Date.parse(f.ate) - Date.parse(f.de)) / 86400000) + 1 },
    filters: { direction: f.sentido, categories: f.categorias, tags: f.etiquetas, search: filtrosBrutos.search || "", min: f.minimo, max: f.maximo, order: f.ordem },
    tagsAvailable: Object.entries(contestacoes.ETIQUETAS).map(([code, name]) => ({ code, name })),
    summary: {
      openingBalance: centavosParaReais(saldoInicial),
      closingBalance: centavosParaReais(saldoFinal),
      in: centavosParaReais(entradas),
      out: centavosParaReais(saidas),
      net: centavosParaReais(entradas - saidas),
      count: todas.length,
      biggestIn: maior("IN"),
      biggestOut: maior("OUT"),
      truncated: linhas.length >= MAXIMO_LINHAS,
    },
    filtered: { count: lista.length, in: centavosParaReais(filtradasEntradas), out: centavosParaReais(filtradasSaidas) },
    byCategory: porCategoria,
    days: dias,
    categoriesAvailable: CATEGORIAS.map((c) => ({ code: c, name: NOME_CATEGORIA[c] })),
    _interno: { conta, f },
  };
}

async function extrato(usuario, filtros) {
  const { _interno, ...resposta } = await montar(usuario, filtros);
  return resposta;
}

// ------------------------------------------------------------ Para usar / Usado

// "Para usar": quanto dá para gastar agora (saldo, limite da conta e limite do cartão).
// "Usado": quanto saiu no mês, por categoria, comparado com o mês anterior.
async function resumoDoMes(usuario, mesTexto) {
  const mes = /^\d{4}-\d{2}$/.test(String(mesTexto || "")) ? mesTexto : hoje().slice(0, 7);
  const [ano, m] = mes.split("-").map(Number);
  const primeiro = `${mes}-01`;
  const ultimo = new Date(Date.UTC(ano, m, 0)).toISOString().slice(0, 10);
  const anterior = new Date(Date.UTC(ano, m - 2, 1)).toISOString().slice(0, 7);
  const ultimoAnterior = new Date(Date.UTC(ano, m - 1, 0)).toISOString().slice(0, 10);

  const fmt = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  const [atual, passado, conta] = await Promise.all([
    montar(usuario, { from: fmt(primeiro), to: fmt(ultimo > hoje() ? hoje() : ultimo) }),
    montar(usuario, { from: fmt(`${anterior}-01`), to: fmt(ultimoAnterior) }),
    contas.contaPrincipal(usuario.clienteId),
  ]);

  // Cartão: limite disponível e fatura atual (se a parte de fatura já existir no banco).
  let cartao = null;
  try {
    const r = await require("./faturas").resumo(usuario);
    cartao = { available: r.limit.available, total: r.limit.total, used: r.limit.used, currentInvoice: r.current.total };
  } catch (erro) {
    if (!["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"].includes(erro.code)) throw erro;
  }

  const saldo = textoParaCentavos(conta.saldo);
  const chequeEspecial = textoParaCentavos(conta.limite_cheque_especial);
  const gastoPorCategoria = atual.byCategory.map((c) => {
    const antes = passado.byCategory.find((p) => p.category === c.category);
    return { category: c.category, name: c.name, out: c.out, in: c.in, previousOut: antes ? antes.out : 0 };
  }).sort((a, b) => b.out - a.out);

  return {
    month: mes,
    toUse: {
      balance: centavosParaReais(saldo),
      overdraft: centavosParaReais(chequeEspecial),
      card: cartao,
      total: centavosParaReais(saldo + chequeEspecial + (cartao ? Math.round(cartao.available * 100) : 0)),
    },
    used: {
      out: atual.summary.out,
      in: atual.summary.in,
      previousOut: passado.summary.out,
      byCategory: gastoPorCategoria,
    },
  };
}

// ------------------------------------------------------------ uma movimentação (comprovante)

async function movimentacaoDoCliente(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Movimentação não encontrada.");
  const conta = await contas.contaPrincipal(usuario.clienteId);
  const [linha] = await consultar(
    `SELECT id, tipo, valor, descricao, descricao_cifrada, data_hora, saldo_anterior, saldo_posterior, status, identificador
       FROM transacao WHERE id = ? AND conta_id = ?`,
    [id, conta.id],
  );
  if (!linha) throw new ErroApi(404, "Movimentação não encontrada.");
  const [aberta] = await movimentacao.abrirDescricoes([linha]);
  const { _centavos, _variacao, ...publico } = linhaParaApp(aberta, aberta.descricao);
  return { conta, item: publico };
}

module.exports = { extrato, montar, resumoDoMes, movimentacaoDoCliente, CATEGORIAS, NOME_CATEGORIA, TITULOS };
