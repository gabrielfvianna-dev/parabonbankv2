// Lembretes: o que vai ser pago nos próximos dias, num lugar só.
//
// Junta, em ordem de data:
//   - boletos no nome da pessoa (inclusive os do carnê de empréstimo, com aviso de débito automático);
//   - mensalidades de seguro;
//   - fatura do cartão (a que ainda tem valor a pagar);
//   - lembretes que a própria pessoa criou (ex.: aluguel todo dia 5), com título CIFRADO.
// A pessoa escolhe a janela (3, 7, 15 ou 30 dias), o que entra e se mostra o que já venceu.
// Cada tipo de origem que ainda não existe no banco (migração não aplicada) é simplesmente pulado.

"use strict";

const { consultar } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { textoParaCentavos, centavosParaReais, centavosParaTexto, valorDoAppParaCentavos } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const { hoje } = require("../credito/regras");
const internos = require("./internos");
const auditoria = require("./auditoria");
const faturas = require("./faturas");

const CAMPO_TITULO = "lembrete_titulo";
const JANELAS = [3, 7, 15, 30];
const PADRAO = { janela_dias: 7, incluir_boletos: 1, incluir_fatura: 1, incluir_seguros: 1, incluir_pessoais: 1, mostrar_vencidos: 1 };
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];

const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);

// Consulta que não derruba a tela se a tabela daquela parte ainda não existir.
async function seExistir(trabalho) {
  try {
    return await trabalho();
  } catch (erro) {
    if (SEM_TABELA.includes(erro.code)) return [];
    throw erro;
  }
}

async function config(clienteId) {
  const [linha] = await seExistir(() => consultar("SELECT * FROM lembrete_config WHERE cliente_id = ?", [clienteId]));
  return { ...PADRAO, ...(linha || {}) };
}

function configParaApp(c) {
  return {
    windowDays: Number(c.janela_dias),
    windowOptions: JANELAS,
    includeBoletos: Boolean(Number(c.incluir_boletos)),
    includeInvoice: Boolean(Number(c.incluir_fatura)),
    includeInsurance: Boolean(Number(c.incluir_seguros)),
    includePersonal: Boolean(Number(c.incluir_pessoais)),
    showOverdue: Boolean(Number(c.mostrar_vencidos)),
  };
}

// Próxima data de um lembrete pessoal (no mensal, o mesmo dia de cada mês; dia 31 vira o último do mês).
function proximaData(l, hojeIso) {
  const inicio = String(l.data).slice(0, 10);
  const feito = l.concluido_ate ? String(l.concluido_ate).slice(0, 10) : null;
  if (l.recorrencia === "UNICO") return feito ? null : inicio;
  const dia = Number(inicio.slice(8, 10));
  let [ano, mes] = (feito && feito >= hojeIso ? feito : hojeIso).slice(0, 7).split("-").map(Number);
  for (let i = 0; i < 14; i += 1) {
    const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    const candidata = `${ano}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
    if (candidata >= inicio && (!feito || candidata > feito)) return candidata;
    mes += 1;
    if (mes > 12) { mes = 1; ano += 1; }
  }
  return null;
}

// A lista de lembretes. "dias" (opcional) troca a janela só nesta consulta.
async function proximos(usuario, { dias } = {}) {
  const c = await config(usuario.clienteId);
  const janela = JANELAS.includes(Number(dias)) ? Number(dias) : Number(c.janela_dias);
  const hojeIso = hoje();
  const ate = somarDias(hojeIso, janela);
  const desde = Number(c.mostrar_vencidos) ? somarDias(hojeIso, -60) : hojeIso;
  const itens = [];

  if (Number(c.incluir_boletos)) {
    const boletos = await seExistir(() => consultar(
      `SELECT c.id, c.valor, DATE_FORMAT(c.vencimento, '%Y-%m-%d') AS vencimento, c.linha_digitavel, c.descricao_cifrada,
              c.parcela_emprestimo_id, e.nome_completo, e.nome_social, pe.numero_parcela, em.quantidade_parcelas, em.tipo AS emprestimo_tipo
         FROM cobranca c
         LEFT JOIN cliente e ON e.id = c.emissor_cliente_id
         LEFT JOIN parcela_emprestimo pe ON pe.id = c.parcela_emprestimo_id
         LEFT JOIN emprestimo em ON em.id = pe.emprestimo_id
        WHERE c.pagador_cliente_id = ? AND c.status = 'PENDENTE' AND c.vencimento BETWEEN ? AND ?
        ORDER BY c.vencimento LIMIT 100`,
      [usuario.clienteId, desde, ate],
    ));
    const { DEBITO_AUTOMATICO, NOMES } = require("./credito"); // aqui para não criar ciclo na carga
    for (const b of boletos) {
      const parcela = Boolean(b.parcela_emprestimo_id);
      itens.push({
        kind: parcela ? "LOAN_INSTALLMENT" : "BOLETO",
        title: parcela ? `Parcela ${b.numero_parcela}/${b.quantidade_parcelas} - ${NOMES[b.emprestimo_tipo] || "Empréstimo"}` : `Boleto de ${b.nome_social || b.nome_completo}`,
        amount: formatar.reais(b.valor),
        date: b.vencimento,
        automaticDebit: parcela && DEBITO_AUTOMATICO.includes(b.emprestimo_tipo),
        action: { screen: "/pagar", code: b.linha_digitavel },
      });
    }
  }

  if (Number(c.incluir_seguros)) {
    const seguros = await seExistir(() => consultar(
      `SELECT id, produto, premio_total, DATE_FORMAT(proximo_vencimento, '%Y-%m-%d') AS vencimento, status
         FROM seguro_apolice WHERE cliente_id = ? AND status IN ('ATIVA','SUSPENSA') AND proximo_vencimento BETWEEN ? AND ?`,
      [usuario.clienteId, desde, ate],
    ));
    const regrasSeguro = require("../seguros/regras");
    for (const s of seguros) {
      itens.push({
        kind: "INSURANCE",
        title: `Mensalidade - ${regrasSeguro.PRODUTOS[s.produto].nome}`,
        amount: formatar.reais(s.premio_total),
        date: s.vencimento,
        automaticDebit: true,
        suspended: s.status === "SUSPENSA",
        action: { screen: "/seguro", id: Number(s.id) },
      });
    }
  }

  if (Number(c.incluir_fatura)) {
    await seExistir(() => faturas.atualizarFaturas(usuario.clienteId));
    const abertas = await seExistir(() => consultar(
      `SELECT f.referencia, DATE_FORMAT(f.vencimento, '%Y-%m-%d') AS vencimento, COALESCE(SUM(l.valor), 0) AS total
         FROM cartao_fatura f LEFT JOIN fatura_lancamento l ON l.fatura_id = f.id
        WHERE f.cliente_id = ? AND f.status IN ('ABERTA','FECHADA') AND f.vencimento BETWEEN ? AND ?
        GROUP BY f.id HAVING total > 0`,
      [usuario.clienteId, desde, ate],
    ));
    for (const f of abertas) {
      itens.push({
        kind: "INVOICE",
        title: "Fatura do cartão",
        amount: formatar.reais(f.total),
        date: f.vencimento,
        automaticDebit: false,
        action: { screen: "/fatura", reference: f.referencia },
      });
    }
  }

  if (Number(c.incluir_pessoais)) {
    const meus = await seExistir(() => consultar(
      "SELECT id, titulo_cifrado, valor, data, recorrencia, concluido_ate FROM lembrete WHERE cliente_id = ? AND ativo = 1 LIMIT 100",
      [usuario.clienteId],
    ));
    const titulos = await internos.abrirLote(CAMPO_TITULO, meus.map((l) => l.titulo_cifrado));
    meus.forEach((l, i) => {
      const data = proximaData(l, hojeIso);
      if (!data || data > ate || data < desde) return;
      itens.push({
        kind: "PERSONAL",
        id: Number(l.id),
        title: titulos[i],
        amount: formatar.reais(l.valor),
        date: data,
        repeat: l.recorrencia === "MENSAL" ? "MONTHLY" : "ONCE",
        automaticDebit: false,
      });
    });
  }

  itens.sort((a, b) => a.date.localeCompare(b.date));
  const comDias = itens.map((x) => {
    const faltam = diasEntre(hojeIso, x.date);
    return { ...x, daysLeft: faltam, overdue: faltam < 0, date: formatar.data(x.date) };
  });
  const total = comDias.filter((x) => !x.overdue).reduce((s, x) => s + textoParaCentavos(String(x.amount ?? 0)), 0);
  return {
    windowDays: janela,
    settings: configParaApp(c),
    total: centavosParaReais(total),
    items: comDias,
  };
}

// ------------------------------------------------------------ configurações e lembretes pessoais

async function salvarConfig(corpo, usuario) {
  const atual = await config(usuario.clienteId);
  const novo = { ...atual };
  if (corpo?.windowDays !== undefined) {
    if (!JANELAS.includes(Number(corpo.windowDays))) throw erroDeValidacao({ windowDays: "Escolha 3, 7, 15 ou 30 dias." });
    novo.janela_dias = Number(corpo.windowDays);
  }
  const chaves = { includeBoletos: "incluir_boletos", includeInvoice: "incluir_fatura", includeInsurance: "incluir_seguros",
    includePersonal: "incluir_pessoais", showOverdue: "mostrar_vencidos" };
  for (const [app, banco] of Object.entries(chaves)) {
    if (corpo?.[app] !== undefined) {
      if (typeof corpo[app] !== "boolean") throw erroDeValidacao({ [app]: "Use ligado ou desligado." });
      novo[banco] = corpo[app] ? 1 : 0;
    }
  }
  await consultar(
    `INSERT INTO lembrete_config (cliente_id, janela_dias, incluir_boletos, incluir_fatura, incluir_seguros, incluir_pessoais, mostrar_vencidos)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE janela_dias = VALUES(janela_dias), incluir_boletos = VALUES(incluir_boletos),
       incluir_fatura = VALUES(incluir_fatura), incluir_seguros = VALUES(incluir_seguros),
       incluir_pessoais = VALUES(incluir_pessoais), mostrar_vencidos = VALUES(mostrar_vencidos)`,
    [usuario.clienteId, novo.janela_dias, novo.incluir_boletos, novo.incluir_fatura, novo.incluir_seguros,
      novo.incluir_pessoais, novo.mostrar_vencidos],
  );
  return { message: "Lembretes ajustados.", settings: configParaApp(novo) };
}

async function criar(corpo, usuario) {
  const erros = {};
  const titulo = String(corpo?.title ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (titulo.length < 2) erros.title = "Dê um nome ao lembrete (ex.: Aluguel).";
  let valor = null;
  if (corpo?.amount !== undefined && corpo.amount !== null && corpo.amount !== "") {
    valor = valorDoAppParaCentavos(corpo.amount);
    if (valor === null || valor <= 0) erros.amount = "Valor inválido.";
  }
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(corpo?.date ?? ""));
  const data = m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  if (!data || Number.isNaN(Date.parse(`${data}T00:00:00`))) erros.date = "Data no formato DD-MM-AAAA.";
  const recorrencia = corpo?.repeat === "MONTHLY" ? "MENSAL" : "UNICO";
  if (Object.keys(erros).length) throw erroDeValidacao(erros);

  const [{ total }] = await consultar("SELECT COUNT(*) AS total FROM lembrete WHERE cliente_id = ? AND ativo = 1", [usuario.clienteId]);
  if (Number(total) >= 50) throw new ErroApi(400, "Você já tem 50 lembretes. Apague algum para criar outro.");

  const [cifrado] = await internos.protegerLote(CAMPO_TITULO, [titulo]);
  const novo = await consultar(
    "INSERT INTO lembrete (cliente_id, titulo_cifrado, valor, data, recorrencia) VALUES (?, ?, ?, ?, ?)",
    [usuario.clienteId, cifrado, valor === null ? null : centavosParaTexto(valor), data, recorrencia],
  );
  await auditoria.registrar({ acao: "LEMBRETE_CRIAR", entidade: "lembrete", entidadeId: novo.insertId, resultado: "SUCESSO", usuario });
  return { message: "Lembrete criado." };
}

async function lembreteDoCliente(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Lembrete não encontrado.");
  const [l] = await consultar("SELECT * FROM lembrete WHERE id = ? AND cliente_id = ? AND ativo = 1", [id, usuario.clienteId]);
  if (!l) throw new ErroApi(404, "Lembrete não encontrado.");
  return l;
}

// "Já paguei": no mensal, pula para o mês seguinte; no único, some da lista.
async function concluir(idTexto, usuario) {
  const l = await lembreteDoCliente(idTexto, usuario);
  const data = proximaData(l, hoje());
  if (!data) throw new ErroApi(400, "Este lembrete não tem próxima data.");
  await consultar("UPDATE lembrete SET concluido_ate = ? WHERE id = ?", [data, l.id]);
  return { message: l.recorrencia === "MENSAL" ? "Feito! Lembro de novo no mês que vem." : "Feito!" };
}

// Apagar = desligar (o registro fica, mas some do app).
async function apagar(idTexto, usuario) {
  const l = await lembreteDoCliente(idTexto, usuario);
  await consultar("UPDATE lembrete SET ativo = 0 WHERE id = ?", [l.id]);
  await auditoria.registrar({ acao: "LEMBRETE_APAGAR", entidade: "lembrete", entidadeId: l.id, resultado: "SUCESSO", usuario });
  return { message: "Lembrete apagado." };
}

module.exports = { proximos, salvarConfig, criar, concluir, apagar, proximaData };
