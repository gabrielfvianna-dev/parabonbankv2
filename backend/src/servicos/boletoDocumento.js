// Documento do boleto (para virar PDF no celular).
//
// O servidor monta o HTML no layout de boleto bancário (recibo do pagador + ficha de compensação,
// com linha digitável e código de barras ITF). O app só transforma esse HTML em PDF (expo-print)
// e abre o "compartilhar" do celular. Assim a regra do boleto fica toda no backend.
//
// Segurança:
//   - Só gera para quem tem a linha digitável (o mesmo que consultar) ou para quem emitiu.
//   - CPF sai mascarado (***.982.247-**); CNPJ sai completo (é dado público de empresa).
//   - CPF/CNPJ e descrição são abertos pela criptografia só para montar o documento; nada é gravado.
//   - Todo texto que veio de pessoas (nomes, descrição) é escapado: não vira código no HTML.
//   - Boleto pago, cancelado ou recusado sai com uma marca d'água dizendo isso.

"use strict";

const { consultar } = require("../db");
const { ErroApi } = require("../utils/erros");
const formatar = require("../utils/formatadores");
const boleto = require("../utils/boleto");
const codigoBarras = require("../utils/codigoBarras");
const internos = require("./internos");
const auditoria = require("./auditoria");

const escapar = (texto) =>
  String(texto ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const mascararCpf = (cpf) => (cpf && cpf.length === 11 ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : "");
const formatarCnpj = (c) => (c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : "");

const reais = (valor) => Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// CPF (mascarado) ou CNPJ de um cliente, aberto pela criptografia.
async function documentoDe(cifradoCpf, cifradoCnpj) {
  if (cifradoCnpj) return `CNPJ ${formatarCnpj((await internos.abrir({ cnpj: cifradoCnpj })).cnpj)}`;
  if (cifradoCpf) return `CPF ${mascararCpf((await internos.abrir({ cpf: cifradoCpf })).cpf)}`;
  return "";
}

async function documento(corpo, usuario) {
  const lido = boleto.lerCodigo(corpo?.code);
  if (lido.erro) throw new ErroApi(400, lido.erro);

  const [b] = await consultar(
    `SELECT c.id, c.codigo, c.codigo_barras, c.linha_digitavel, c.valor, c.vencimento, c.status, c.criada_em,
            c.paga_em, c.descricao_cifrada, c.emissor_cliente_id,
            e.nome_completo AS e_nome, e.nome_social AS e_social, e.cpf_cifrado AS e_cpf, e.cnpj_cifrado AS e_cnpj,
            p.nome_completo AS p_nome, p.nome_social AS p_social, p.cpf_cifrado AS p_cpf, p.cnpj_cifrado AS p_cnpj,
            ct.numero_conta, ct.digito AS conta_digito, a.codigo_agencia, a.digito AS agencia_digito,
            c.parcela_emprestimo_id, pe.numero_parcela, em.quantidade_parcelas, em.tipo AS emprestimo_tipo,
            em.contrato_impressao
       FROM cobranca c
       LEFT JOIN cliente e ON e.id = c.emissor_cliente_id
       JOIN cliente p ON p.id = c.pagador_cliente_id
       LEFT JOIN conta ct ON ct.id = c.emissor_conta_id
       LEFT JOIN agencia a ON a.id = ct.agencia_id
       LEFT JOIN parcela_emprestimo pe ON pe.id = c.parcela_emprestimo_id
       LEFT JOIN emprestimo em ON em.id = pe.emprestimo_id
      WHERE c.codigo_barras = ?`,
    [lido.codigoBarras],
  );
  if (!b) throw new ErroApi(404, "Boleto não encontrado. Confira o código.");

  const [docEmissor, docPagador, [descricao]] = await Promise.all([
    documentoDe(b.e_cpf, b.e_cnpj),
    documentoDe(b.p_cpf, b.p_cnpj),
    internos.abrirLote("cobranca_descricao", [b.descricao_cifrada]),
  ]);

  await auditoria.registrar({ acao: "BOLETO_DOCUMENTO", entidade: "cobranca", entidadeId: b.id, resultado: "SUCESSO", usuario });

  // Boleto de parcela (carnê): quem recebe é o próprio banco.
  const deParcela = Boolean(b.parcela_emprestimo_id);
  const { NOMES, DEBITO_AUTOMATICO } = require("./credito"); // aqui para não criar ciclo na carga
  const dados = {
    beneficiario: deParcela ? "Parabon Bank" : b.e_social || b.e_nome,
    razaoBeneficiario: deParcela ? "Parabon Bank (banco 999)" : b.e_nome,
    docEmissor: deParcela ? "Carteira de crédito" : docEmissor,
    pagador: b.p_social || b.p_nome,
    docPagador,
    agenciaConta: deParcela
      ? "0001 / Carteira de crédito"
      : `${b.codigo_agencia}${b.agencia_digito ? `-${b.agencia_digito}` : ""} / ${b.numero_conta}-${b.conta_digito}`,
    parcela: deParcela
      ? {
          texto: `Parcela ${b.numero_parcela} de ${b.quantidade_parcelas} - ${NOMES[b.emprestimo_tipo] || "Empréstimo"}`,
          automatico: DEBITO_AUTOMATICO.includes(b.emprestimo_tipo),
        }
      : null,
    vencimento: formatar.data(b.vencimento),
    emissao: formatar.data(String(b.criada_em).slice(0, 10)),
    valor: reais(formatar.reais(b.valor)),
    numeroDocumento: b.codigo,
    nossoNumero: b.codigo_barras.slice(19),
    linha: boleto.formatarLinha(b.linha_digitavel),
    barras: codigoBarras.svg(b.codigo_barras, { altura: 50, escala: 1.5 }), // ~10 cm, perto da medida oficial
    descricao: descricao || "",
    marca: { PAGA: "PAGO", CANCELADA: "CANCELADO", RECUSADA: "RECUSADO" }[b.status] || "",
  };

  return { fileName: `boleto-${b.codigo}.pdf`, html: montarHtml(dados) };
}

function campo(rotulo, valor, extra = "") {
  return `<td class="c ${extra}"><div class="r">${escapar(rotulo)}</div><div class="v">${escapar(valor)}</div></td>`;
}

function montarHtml(d) {
  const marca = d.marca ? `<div class="marca">${escapar(d.marca)}</div>` : "";
  const instrucoes = (d.parcela
    ? [
        d.parcela.texto,
        d.parcela.automatico
          ? "DÉBITO AUTOMÁTICO PROGRAMADO: esta parcela será debitada da sua conta no vencimento. Se preferir, pague este boleto antes; aí o débito não acontece."
          : "Pague digitando ou colando a linha digitável em Pagar.",
        "Após o vencimento: multa de 2% e juros de mora de 1% ao mês, pro rata dia.",
      ]
    : [
        "Pagável em qualquer canal do Parabon Bank até o vencimento.",
        "Pague digitando ou colando a linha digitável em Pagar.",
        d.descricao ? `Referente a: ${d.descricao}` : "",
      ]
  ).filter(Boolean).map(escapar).join("<br>");

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1E1E1E; margin: 0; position: relative; }
  .topo { background: #5B0F18; color: #F8F1E7; padding: 14px 18px; border-radius: 10px; display: flex; justify-content: space-between; align-items: center; }
  .marca-nome { font-size: 22px; font-weight: 700; letter-spacing: 3px; }
  .marca-sub { font-size: 11px; letter-spacing: 4px; color: #D8A7A7; }
  .topo-dir { text-align: right; font-size: 12px; }
  h2 { font-size: 13px; color: #5B0F18; margin: 18px 0 6px; text-transform: uppercase; letter-spacing: 1px; }
  table { width: 100%; border-collapse: collapse; }
  .c { border: 1px solid #D8A7A7; padding: 4px 6px; vertical-align: top; }
  .r { font-size: 8px; color: #7A1F2B; text-transform: uppercase; }
  .v { font-size: 12px; font-weight: 700; margin-top: 2px; }
  .dir { text-align: right; }
  .destaque { background: #F8F1E7; }
  .cab { display: flex; align-items: center; border-bottom: 2px solid #5B0F18; padding-bottom: 4px; margin-top: 10px; }
  .cab .banco { font-size: 18px; font-weight: 700; color: #5B0F18; padding-right: 10px; border-right: 2px solid #5B0F18; }
  .cab .cod { font-size: 18px; font-weight: 700; padding: 0 10px; border-right: 2px solid #5B0F18; }
  .cab .linha { font-family: "Courier New", monospace; font-size: 14px; font-weight: 700; padding-left: 10px; }
  .corte { border-top: 1px dashed #7A1F2B; margin: 18px 0 4px; font-size: 9px; color: #7A1F2B; text-align: right; }
  .barras { margin-top: 10px; }
  .instr { font-size: 11px; line-height: 16px; }
  .marca { position: absolute; top: 300px; left: 0; right: 0; text-align: center; font-size: 110px; font-weight: 700;
           color: rgba(122, 31, 43, 0.15); transform: rotate(-20deg); }
  .rodape { margin-top: 14px; font-size: 9px; color: #6B6B6B; text-align: center; }
</style></head>
<body>
${marca}
<div class="topo">
  <div><div class="marca-nome">PARABON</div><div class="marca-sub">BANK</div></div>
  <div class="topo-dir">Boleto de cobrança<br><b>${escapar(d.valor)}</b> · vence ${escapar(d.vencimento)}</div>
</div>

<h2>Recibo do pagador</h2>
<table>
  <tr>${campo("Beneficiário", `${d.beneficiario} · ${d.docEmissor}`)}${campo("Vencimento", d.vencimento, "dir destaque")}</tr>
  <tr>${campo("Pagador", `${d.pagador} · ${d.docPagador}`)}${campo("Valor do documento", d.valor, "dir destaque")}</tr>
  <tr>${campo("Nº do documento", d.numeroDocumento)}${campo("Nosso número", d.nossoNumero, "dir")}</tr>
</table>

<div class="corte">corte aqui</div>

<div class="cab"><div class="banco">Parabon Bank</div><div class="cod">999-9</div><div class="linha">${escapar(d.linha)}</div></div>
<table>
  <tr>${campo("Local de pagamento", "Em qualquer canal do Parabon Bank")}${campo("Vencimento", d.vencimento, "dir destaque")}</tr>
  <tr>${campo("Beneficiário", `${d.razaoBeneficiario} · ${d.docEmissor}`)}${campo("Agência / Código do beneficiário", d.agenciaConta, "dir")}</tr>
  <tr>${campo("Data do documento", d.emissao)}${campo("Nosso número", d.nossoNumero, "dir")}</tr>
  <tr>${campo("Nº do documento", d.numeroDocumento)}${campo("(=) Valor do documento", d.valor, "dir destaque")}</tr>
  <tr><td class="c" colspan="2"><div class="r">Instruções</div><div class="instr">${instrucoes}</div></td></tr>
  <tr>${campo("Pagador", `${d.pagador} · ${d.docPagador}`)}<td class="c"></td></tr>
</table>
<div class="barras">${d.barras}</div>
<div class="rodape">Documento gerado pelo app Parabon Bank. Confira sempre o beneficiário antes de pagar.</div>
</body></html>`;
}

module.exports = { documento, escapar, mascararCpf };
