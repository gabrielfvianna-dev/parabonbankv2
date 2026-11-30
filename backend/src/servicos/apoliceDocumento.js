// Documento da apólice de seguro, para virar PDF no celular.
//
// A apólice aceita fica cifrada no banco. Aqui ela é aberta pela criptografia, conferida pela
// impressão digital (se alguém tivesse mexido no banco, o documento sai com um aviso vermelho)
// e montada em HTML com coberturas, valores, carências, franquia, beneficiários e o registro do aceite.
// Só o dono da apólice gera. Todo texto que veio de pessoas é escapado (não vira código no HTML).

"use strict";

const { escapar } = require("./boletoDocumento");
const seguros = require("./seguros");
const auditoria = require("./auditoria");

const reais = (centavos) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const PLANOS = { BASICO: "Básico", COMPLETO: "Completo", UNICO: "Único", PERSONALIZADO: "Personalizado" };

async function documento(idTexto, usuario) {
  const { apolice: a, integro, impressao, status } = await seguros.apoliceAceita(idTexto, usuario);
  await auditoria.registrar({ acao: "APOLICE_DOCUMENTO", entidade: "seguro_apolice", entidadeId: Number(idTexto), resultado: "SUCESSO", usuario });

  const linha = (rotulo, valor) => `<tr><th>${escapar(rotulo)}</th><td>${escapar(valor)}</td></tr>`;
  const d = a.detalhes || {};

  // Bloco do que foi segurado, conforme o produto.
  let segurado = "";
  if (a.produto === "VIDA") {
    const lista = d.beneficiarios?.length
      ? d.beneficiarios.map((b) => `<li>${escapar(b.nome)}${b.parentesco ? ` (${escapar(b.parentesco)})` : ""}: ${b.percentual}%</li>`).join("")
      : "<li>Herdeiros legais (nenhum beneficiário indicado)</li>";
    segurado = `<h2>Beneficiários</h2><ul>${lista}</ul>`;
  } else if (a.produto === "CELULAR") {
    segurado = `<h2>Aparelho segurado</h2><table class="quadro">
      ${linha("Modelo", d.modelo)}${linha("IMEI", `••••••••••${String(d.imei).slice(-5)}`)}${linha("Valor do aparelho", reais(d.valorAparelho))}</table>`;
  } else if (a.produto === "EMPRESA") {
    const e = d.endereco;
    segurado = `<h2>Local segurado</h2><table class="quadro">
      ${linha("Endereço", `${e.logradouro}, ${e.numero} - ${e.cidade}/${e.uf} - CEP ${e.cep.slice(0, 5)}-${e.cep.slice(5)}`)}</table>`;
  }

  const coberturas = a.coberturas.map((c) => `<tr><td>${escapar(c.nome)}</td><td class="n">${reais(c.valor)}</td></tr>`).join("");
  const marca = status === "CANCELADA" ? `<div class="marca">CANCELADA</div>` : "";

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
  .cob td { border-bottom: 1px solid #F0E3E3; padding: 4px 6px; }
  .cob td.n { text-align: right; font-weight: 700; }
  .destaque td { background: #F8F1E7; font-size: 13px; }
  ol, ul { padding-left: 18px; line-height: 16px; }
  .aceite { background: #F8F1E7; border-left: 4px solid #7A1F2B; padding: 8px 10px; margin-top: 12px; }
  .alerta { background: #7A1F2B; color: #fff; padding: 8px; border-radius: 6px; margin-top: 10px; font-weight: 700; }
  .marca { position: absolute; top: 260px; left: 0; right: 0; text-align: center; font-size: 90px; font-weight: 700;
           color: rgba(122, 31, 43, 0.13); transform: rotate(-20deg); }
  .rodape { margin-top: 12px; font-size: 9px; color: #6B6B6B; word-break: break-all; }
</style></head><body>
${marca}
<div class="topo"><div><div class="nome">PARABON</div><div class="sub">BANK</div></div>
  <div style="text-align:right">Apólice de seguro<br><b>${escapar(a.numero)}</b></div></div>
${integro ? "" : `<div class="alerta">ATENÇÃO: esta apólice não confere com a impressão digital registrada no aceite. Procure o banco.</div>`}

<h1>${escapar(a.nomeProduto)} · plano ${escapar(PLANOS[a.plano] || a.plano)}</h1>
<table class="quadro">
  ${linha("Segurado", `${a.segurado.nome} · ${a.segurado.documento}`)}
  ${linha("Conta de débito", a.conta)}
  ${linha("Início da vigência", data(a.vigencia.inicio))}
  ${linha("Renovação", a.vigencia.renovacao)}
</table>

<h2>Coberturas</h2>
<table class="cob">${coberturas}</table>

<h2>Valores</h2>
<table class="quadro">
  ${linha("Prêmio líquido mensal", reais(a.premioLiquido))}
  ${linha(`IOF (${(a.aliquotaIof * 100).toFixed(2).replace(".", ",")}%)`, reais(a.iof))}
  <tr class="destaque"><th>Mensalidade total</th><td>${reais(a.premioTotal)}</td></tr>
  ${linha("Como o preço foi calculado", a.resumoTaxa)}
  ${linha("Franquia", a.franquiaTexto)}
  ${linha("Carência", a.carencias.join(" "))}
</table>

${segurado}

<h2>Condições</h2>
<ol>${a.condicoes.map((c) => `<li>${escapar(c)}</li>`).join("")}</ol>

<div class="aceite">Aceite eletrônico em ${escapar(data(a.aceite.em.slice(0, 10)))} às ${escapar(a.aceite.em.slice(11, 16))},
  com a senha do segurado${a.aceite.ip ? `, a partir do IP ${escapar(a.aceite.ip)}` : ""}. Regras: ${escapar(a.versao)}.</div>
<div class="rodape">Impressão digital (HMAC-SHA256): ${escapar(impressao)}</div>
</body></html>`;

  return { fileName: `apolice-${a.numero}.pdf`, html };
}

module.exports = { documento };
