// Documento do contrato de empréstimo (CCB - Cédula de Crédito Bancário), para virar PDF no celular.
//
// O contrato aceito fica cifrado no banco. Aqui ele é aberto pela criptografia, conferido pela
// impressão digital (se alguém tivesse mexido no banco, o documento sai com um aviso) e montado
// em HTML com todas as condições, o cronograma e o registro do aceite.
// Só o dono do empréstimo pode gerar. CPF sai mascarado; todo texto é escapado.

"use strict";

const { escapar, mascararCpf } = require("./boletoDocumento");
const credito = require("./credito");
const clientes = require("./clientes");
const auditoria = require("./auditoria");

const reais = (texto) => Number(texto).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const pct = (n) => `${Number(n).toFixed(2).replace(".", ",")}%`;
const formatarCnpj = (c) => (c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : "");

async function documento(idTexto, usuario) {
  const { contrato: c, integro, impressao, status } = await credito.contratoDoEmprestimo(idTexto, usuario);
  const linha = await clientes.buscarLinha(usuario.clienteId);
  const abertos = await clientes.dadosAbertos(linha);
  const documentoEmitente = abertos.cnpj ? `CNPJ ${formatarCnpj(abertos.cnpj)}` : `CPF ${mascararCpf(abertos.cpf)}`;
  await auditoria.registrar({ acao: "CONTRATO_DOCUMENTO", entidade: "emprestimo", entidadeId: Number(idTexto), resultado: "SUCESSO", usuario });

  const marca = { PAGO: "QUITADO", CANCELADO: "CANCELADO" }[status] || "";
  const linhasCronograma = c.cronograma.map((l) => `
    <tr><td>${l.n}</td><td>${data(l.vencimento)}</td><td class="n">${reais(l.parcela)}</td>
        <td class="n">${reais(l.juros)}</td><td class="n">${reais(l.amortizacao)}</td><td class="n">${reais(l.saldo)}</td></tr>`).join("");
  const linha2 = (rotulo, valor) => `<tr><th>${escapar(rotulo)}</th><td>${escapar(valor)}</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1E1E1E; font-size: 11px; position: relative; }
  .topo { background: #5B0F18; color: #F8F1E7; padding: 14px 18px; border-radius: 10px; display: flex; justify-content: space-between; }
  .nome { font-size: 20px; font-weight: 700; letter-spacing: 3px; }
  .sub { font-size: 10px; letter-spacing: 4px; color: #D8A7A7; }
  h1 { font-size: 15px; color: #5B0F18; margin: 16px 0 4px; }
  h2 { font-size: 12px; color: #5B0F18; margin: 14px 0 6px; text-transform: uppercase; letter-spacing: 1px; }
  table { width: 100%; border-collapse: collapse; }
  .quadro th { text-align: left; width: 45%; color: #7A1F2B; font-weight: 400; }
  .quadro th, .quadro td { border-bottom: 1px solid #F0E3E3; padding: 4px 6px; }
  .quadro td { font-weight: 700; }
  .destaque td { background: #F8F1E7; font-size: 13px; }
  .crono th { background: #5B0F18; color: #F8F1E7; padding: 4px; font-size: 10px; }
  .crono td { border-bottom: 1px solid #F0E3E3; padding: 3px 4px; text-align: center; }
  .crono td.n { text-align: right; }
  ol { padding-left: 18px; line-height: 16px; }
  .aceite { background: #F8F1E7; border-left: 4px solid #7A1F2B; padding: 8px 10px; margin-top: 12px; }
  .alerta { background: #7A1F2B; color: #fff; padding: 8px; border-radius: 6px; margin-top: 10px; font-weight: 700; }
  .marca { position: absolute; top: 260px; left: 0; right: 0; text-align: center; font-size: 100px; font-weight: 700;
           color: rgba(122, 31, 43, 0.13); transform: rotate(-20deg); }
  .rodape { margin-top: 12px; font-size: 9px; color: #6B6B6B; word-break: break-all; }
</style></head><body>
${marca ? `<div class="marca">${marca}</div>` : ""}
<div class="topo"><div><div class="nome">PARABON</div><div class="sub">BANK</div></div>
  <div style="text-align:right">Cédula de Crédito Bancário<br><b>${escapar(c.numero)}</b></div></div>

<h1>${escapar(c.produto)}</h1>
${integro ? "" : '<div class="alerta">ATENÇÃO: este contrato não confere com a impressão digital registrada. Procure o banco.</div>'}

<h2>Partes</h2>
<table class="quadro">
  ${linha2("Credor", `${c.credor.nome} (banco ${c.credor.banco})`)}
  ${linha2("Emitente (cliente)", `${c.emitente.nome} · ${documentoEmitente}`)}
  ${linha2("Conta para crédito", `Agência ${c.contaCredito.agencia} · Conta ${c.contaCredito.numero}`)}
  ${c.empregador ? linha2("Empregador (consignado)", c.empregador.nome) : ""}
</table>

<h2>Valores e custo (CET)</h2>
<table class="quadro">
  ${linha2("Valor liberado na conta", reais(c.valores.liberado))}
  ${linha2("IOF (financiado)", reais(c.valores.iof))}
  ${linha2("Valor financiado", reais(c.valores.financiado))}
  ${linha2("Parcelas", `${c.cronograma.length}x de ${reais(c.valores.parcela)}`)}
  ${linha2("Total de juros", reais(c.valores.juros))}
  ${linha2("Total a pagar", reais(c.valores.total))}
  ${linha2("Taxa de juros", `${pct(c.taxas.mensal)} ao mês · ${pct(c.taxas.anual)} ao ano`)}
  <tr class="destaque"><th>Custo Efetivo Total (CET)</th><td>${pct(c.taxas.cetMensal)} ao mês · ${pct(c.taxas.cetAnual)} ao ano</td></tr>
  ${linha2("Data do contrato", data(c.datas.contrato))}
  ${linha2("Vencimentos", `de ${data(c.datas.primeiroVencimento)} a ${data(c.datas.ultimoVencimento)}`)}
</table>

<h2>Cronograma (Tabela Price)</h2>
<table class="crono">
  <tr><th>Nº</th><th>Vencimento</th><th>Parcela</th><th>Juros</th><th>Amortização</th><th>Saldo devedor</th></tr>
  ${linhasCronograma}
</table>

<h2>Condições</h2>
<ol>${c.clausulas.map((x) => `<li>${escapar(x)}</li>`).join("")}</ol>

<div class="aceite">
  <b>Aceite eletrônico:</b> ${escapar(c.aceite.meio)}, em ${escapar(c.aceite.em.replace("T", " às "))}.
</div>
<div class="rodape">Impressão digital do contrato (HMAC-SHA256): ${escapar(impressao)}<br>
O contrato original fica guardado cifrado (AES-256-GCM) no Parabon Bank.</div>
</body></html>`;

  return { fileName: `contrato-${c.numero}.pdf`, html };
}

module.exports = { documento };
