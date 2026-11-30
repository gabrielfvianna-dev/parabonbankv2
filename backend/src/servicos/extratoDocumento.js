// Documentos para virar PDF no celular: o extrato oficial do período e o comprovante de uma movimentação.
//
// Cada documento leva um CÓDIGO DE AUTENTICAÇÃO: o HMAC (feito pelo serviço de criptografia) do conteúdo.
// Se alguém editar o PDF, o código não bate mais com o conteúdo (o banco consegue conferir).
// Todo texto que veio de pessoas é escapado; CPF sai mascarado; só o dono da conta gera.

"use strict";

const { escapar, mascararCpf } = require("./boletoDocumento");
const extrato = require("./extrato");
const clientes = require("./clientes");
const internos = require("./internos");
const auditoria = require("./auditoria");

const reais = (n) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataHoraBr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}` : "");
const formatarCnpj = (c) => (c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : "");
const agoraBr = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

// Código de autenticação legível: 32 primeiros caracteres do HMAC, em blocos de 4.
async function autenticar(campo, conteudo) {
  const { impressaoDigital } = await internos.protegerDocumento(campo, JSON.stringify(conteudo));
  return impressaoDigital.slice(0, 32).toUpperCase().match(/.{4}/g).join(" ");
}

async function titular(usuario) {
  const linha = await clientes.buscarLinha(usuario.clienteId);
  const abertos = await clientes.dadosAbertos(linha);
  return {
    nome: linha.nome_social || linha.nome_completo,
    documento: abertos.cnpj ? `CNPJ ${formatarCnpj(abertos.cnpj)}` : `CPF ${mascararCpf(abertos.cpf)}`,
  };
}

const ESTILO = `
  @page { size: A4; margin: 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1E1E1E; font-size: 10.5px; }
  .topo { background: #5B0F18; color: #F8F1E7; padding: 14px 18px; border-radius: 10px; display: flex; justify-content: space-between; }
  .nome { font-size: 20px; font-weight: 700; letter-spacing: 3px; }
  .sub { font-size: 10px; letter-spacing: 4px; color: #D8A7A7; }
  h2 { font-size: 12px; color: #5B0F18; margin: 14px 0 6px; text-transform: uppercase; letter-spacing: 1px; }
  table { width: 100%; border-collapse: collapse; }
  .quadro th { text-align: left; color: #7A1F2B; font-weight: 400; width: 40%; }
  .quadro th, .quadro td { border-bottom: 1px solid #F0E3E3; padding: 4px 6px; }
  .quadro td { font-weight: 700; }
  .cards { display: flex; gap: 8px; margin-top: 10px; }
  .card { flex: 1; background: #F8F1E7; border-radius: 8px; padding: 8px; }
  .card .r { font-size: 9px; color: #7A1F2B; text-transform: uppercase; }
  .card .v { font-size: 14px; font-weight: 700; margin-top: 2px; }
  .lanc th { background: #5B0F18; color: #F8F1E7; padding: 5px 4px; font-size: 9.5px; text-align: left; }
  .lanc td { border-bottom: 1px solid #F0E3E3; padding: 4px; vertical-align: top; }
  .lanc td.n { text-align: right; white-space: nowrap; }
  .dia td { background: #F8F1E7; font-weight: 700; color: #5B0F18; }
  .entra { color: #247A45; } .sai { color: #7A1F2B; }
  .desc { color: #555; font-size: 9.5px; }
  .aut { margin-top: 14px; background: #F8F1E7; border-left: 4px solid #7A1F2B; padding: 8px 10px; }
  .aut b { font-family: "Courier New", monospace; font-size: 12px; letter-spacing: 1px; }
  .rodape { margin-top: 10px; font-size: 8.5px; color: #6B6B6B; }`;

// ------------------------------------------------------------ extrato do período

async function documentoExtrato(filtros, usuario) {
  const r = await extrato.montar(usuario, filtros);
  const t = await titular(usuario);
  const emitidoEm = agoraBr();

  const linhasTabela = r.days.map((d) => `
    <tr class="dia"><td colspan="3">${escapar(d.date)}</td><td class="n">Saldo do dia: ${reais(d.endBalance)}</td></tr>
    ${d.items.map((i) => `<tr>
      <td>${escapar(i.dateTime.slice(11, 16))}</td>
      <td><b>${escapar(i.title)}</b>${i.description ? `<div class="desc">${escapar(i.description)}</div>` : ""}
          ${i.context ? `<div class="desc">${escapar([i.context.tagName, i.context.note].filter(Boolean).join(" · "))}</div>` : ""}
          ${i.identifier ? `<div class="desc">ID ${escapar(i.identifier)}</div>` : ""}</td>
      <td>${escapar(i.categoryName)}</td>
      <td class="n ${i.direction === "IN" ? "entra" : "sai"}">${i.direction === "IN" ? "+" : "-"} ${reais(i.amount)}</td>
    </tr>`).join("")}`).join("");

  const categorias = r.byCategory.map((c) => `<tr><td>${escapar(c.name)}</td><td class="n entra">${reais(c.in)}</td>
      <td class="n sai">${reais(c.out)}</td><td class="n">${c.count}</td></tr>`).join("");

  const filtrosUsados = [
    r.filters.direction === "IN" ? "só entradas" : r.filters.direction === "OUT" ? "só saídas" : "",
    r.filters.categories.length ? `categorias: ${r.filters.categories.map((c) => extrato.NOME_CATEGORIA[c]).join(", ")}` : "",
    r.filters.search ? `busca: "${r.filters.search}"` : "",
  ].filter(Boolean).join(" · ");

  const codigo = await autenticar("extrato_documento", {
    conta: r.account, periodo: r.period, resumo: r.summary, dias: r.days.map((d) => d.items.map((i) => [i.id, i.amount])), emitidoEm,
  });
  await auditoria.registrar({ acao: "EXTRATO_DOCUMENTO", entidade: "conta", entidadeId: r._interno.conta.id, resultado: "SUCESSO", usuario });

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>${ESTILO}</style></head><body>
<div class="topo"><div><div class="nome">PARABON</div><div class="sub">BANK</div></div>
  <div style="text-align:right">Extrato de conta<br><b>${escapar(r.period.from)} a ${escapar(r.period.to)}</b></div></div>

<h2>Dados da conta</h2>
<table class="quadro">
  <tr><th>Titular</th><td>${escapar(t.nome)} · ${escapar(t.documento)}</td></tr>
  <tr><th>Banco / Agência / Conta</th><td>999 Parabon Bank · ${escapar(r.account.agency)} · ${escapar(r.account.number)}</td></tr>
  <tr><th>Período</th><td>${escapar(r.period.from)} a ${escapar(r.period.to)} (${r.period.days} dias)</td></tr>
  ${filtrosUsados ? `<tr><th>Filtros</th><td>${escapar(filtrosUsados)}</td></tr>` : ""}
  <tr><th>Emitido em</th><td>${escapar(emitidoEm)}${usuario.somenteLeitura ? " · pelo acesso de leitura do dono" : ""}</td></tr>
</table>

<div class="cards">
  <div class="card"><div class="r">Saldo inicial</div><div class="v">${reais(r.summary.openingBalance)}</div></div>
  <div class="card"><div class="r">Entradas</div><div class="v entra">${reais(r.summary.in)}</div></div>
  <div class="card"><div class="r">Saídas</div><div class="v sai">${reais(r.summary.out)}</div></div>
  <div class="card"><div class="r">Saldo final</div><div class="v">${reais(r.summary.closingBalance)}</div></div>
</div>

${categorias ? `<h2>Por categoria</h2><table class="lanc"><tr><th>Categoria</th><th>Entradas</th><th>Saídas</th><th>Qtd.</th></tr>${categorias}</table>` : ""}

<h2>Movimentações (${r.filtered.count})</h2>
${r.days.length ? `<table class="lanc"><tr><th>Hora</th><th>Descrição</th><th>Categoria</th><th>Valor</th></tr>${linhasTabela}</table>`
    : "<p>Nenhuma movimentação neste período.</p>"}

<div class="aut">Código de autenticação: <b>${escapar(codigo)}</b><br>
Gerado a partir dos registros do banco. Qualquer alteração neste documento faz o código deixar de conferir.</div>
<div class="rodape">Parabon Bank · Documento gerado pelo app. ${r.summary.truncated ? "Período com muitas movimentações: mostradas as 3.000 primeiras." : ""}</div>
</body></html>`;

  return { fileName: `extrato-${r.period.from}-a-${r.period.to}.pdf`, html, authCode: codigo };
}

// ------------------------------------------------------------ comprovante de uma movimentação

async function comprovante(idTexto, usuario) {
  const { conta, item } = await extrato.movimentacaoDoCliente(idTexto, usuario);
  const t = await titular(usuario);
  const codigo = await autenticar("comprovante", { id: item.id, valor: item.amount, data: item.dateTime, tipo: item.type, id2: item.identifier });
  await auditoria.registrar({ acao: "COMPROVANTE", entidade: "transacao", entidadeId: item.id, resultado: "SUCESSO", usuario });

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>${ESTILO}
  .valor { font-size: 26px; font-weight: 700; margin: 14px 0 4px; } </style></head><body>
<div class="topo"><div><div class="nome">PARABON</div><div class="sub">BANK</div></div>
  <div style="text-align:right">Comprovante<br><b>${escapar(item.title)}</b></div></div>
<div class="valor ${item.direction === "IN" ? "entra" : "sai"}">${item.direction === "IN" ? "+" : "-"} ${reais(item.amount)}</div>
<div>${escapar(dataHoraBr(item.dateTime))}</div>
<h2>Detalhes</h2>
<table class="quadro">
  <tr><th>Tipo</th><td>${escapar(item.title)} (${escapar(item.categoryName)})</td></tr>
  ${item.description ? `<tr><th>Descrição</th><td>${escapar(item.description)}</td></tr>` : ""}
  <tr><th>Situação</th><td>${escapar(item.status === "CONCLUIDA" ? "Concluída" : item.status)}</td></tr>
  ${item.identifier ? `<tr><th>Identificador</th><td>${escapar(item.identifier)}</td></tr>` : ""}
  <tr><th>Conta</th><td>${escapar(t.nome)} · ${escapar(t.documento)}<br>999 Parabon Bank · Ag. ${escapar(conta.codigo_agencia)} · Conta ${escapar(`${conta.numero_conta}-${conta.digito}`)}</td></tr>
  <tr><th>Número da movimentação</th><td>${item.id}</td></tr>
</table>
<div class="aut">Código de autenticação: <b>${escapar(codigo)}</b></div>
<div class="rodape">Parabon Bank · Comprovante gerado pelo app em ${escapar(agoraBr())}.</div>
</body></html>`;
  return { fileName: `comprovante-${item.id}.pdf`, html, authCode: codigo };
}

module.exports = { documentoExtrato, comprovante };
