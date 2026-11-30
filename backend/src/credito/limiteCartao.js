// Quanto de limite de cartão o banco dá para cada cliente (versão "parabon-cartao-v1").
//
// Função pura, igual às regras de empréstimo: recebe o retrato da conta (montado pelo servidor
// a partir das movimentações reais) e devolve o limite com a conta passo a passo.
// O app NUNCA manda o limite que quer ter: ele só pode escolher um valor ABAIXO deste.
//
// Como funciona, em linguagem de gente:
//
//   Pessoa (CPF)
//     1. Renda considerada: a média do que entrou de outras pessoas nos últimos 3 meses
//        (ou o salário, se for maior). Depósito de teste e empréstimo não contam.
//     2. Score -> multiplicador: quem paga em dia ganha mais vezes a renda.
//        A (Excelente) 1,5x · B (Bom) 1,2x · C (Regular) 0,8x · D (Baixo) 0,4x · E: sem cartão.
//     3. Tempo de casa: conta com menos de 3 meses leva metade; de 3 a 12 meses, 80%.
//     4. Desconta as parcelas de empréstimo que já vencem todo mês (para não se enrolar).
//     5. Limite inicial: quem ainda não tem renda na conta, mas está em dia, começa com R$ 200.
//     6. Teto: R$ 50 mil. Arredonda para baixo, de R$ 10 em R$ 10.
//
//   Empresa (CNPJ): igual, trocando renda por FATURAMENTO médio dos últimos 6 meses e
//     tempo de casa por tempo de empresa. Multiplicador A 1,2x · B 1,0x · C 0,6x · D 0,3x.
//     Limite inicial R$ 1.000 e teto R$ 500 mil.
//
//   Qualquer pagamento em atraso agora: sem limite até regularizar.
//
// Limite por tipo de cartão (todos dividem o mesmo limite, como num banco digital):
//   virtual: até o limite todo · virtual 24 h: até R$ 1 mil (CPF) / R$ 10 mil (CNPJ)
//   corporativo (só CNPJ): até R$ 50 mil por funcionário.

"use strict";

const { calcularScore, calcularScoreEmpresa, faixaDoScore, arredondarLimite } = require("./regras");

const VERSAO = "parabon-cartao-v1";

const NOME_FAIXA = { A: "Excelente", B: "Bom", C: "Regular", D: "Baixo", E: "Muito baixo" };

const REGRAS = {
  PF: {
    multiplicador: { A: 1.5, B: 1.2, C: 0.8, D: 0.4 },
    limiteInicial: 20000, // R$ 200
    teto: 5000000, // R$ 50 mil
    tetoPorTipo: { VIRTUAL: Infinity, VIRTUAL_24H: 100000 }, // 24 h: R$ 1 mil
  },
  PJ: {
    multiplicador: { A: 1.2, B: 1.0, C: 0.6, D: 0.3 },
    limiteInicial: 100000, // R$ 1 mil
    teto: 50000000, // R$ 500 mil
    tetoPorTipo: { VIRTUAL: Infinity, VIRTUAL_24H: 1000000, CORPORATIVO: 5000000 },
  },
};

// Tempo de casa (CPF) ou de empresa (CNPJ) vira um ajuste: conta nova começa com menos.
function ajusteDeTempo(meses) {
  if (meses < 3) return 0.5;
  if (meses < 12) return 0.8;
  return 1;
}

const reais = (centavos) =>
  (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function semLimite(base, motivo) {
  const porTipo = Object.fromEntries(Object.keys(REGRAS[base.tipoPessoa].tetoPorTipo).map((t) => [t, 0]));
  return { ...base, disponivel: false, limiteTotal: 0, porTipo, motivo };
}

function calcularLimiteCartao(perfil) {
  const tipoPessoa = perfil.tipoPessoa === "PJ" ? "PJ" : "PF";
  const regra = REGRAS[tipoPessoa];
  const empresa = tipoPessoa === "PJ";

  const score = empresa ? calcularScoreEmpresa(perfil) : calcularScore(perfil);
  const faixa = faixaDoScore(score);
  const base = { versao: VERSAO, tipoPessoa, score, faixa, nomeFaixa: NOME_FAIXA[faixa], passos: [] };

  if (perfil.historico.emAtraso > 0) {
    return semLimite(base, "Você tem pagamento em atraso. Regularize para liberar o limite do cartão.");
  }
  if (faixa === "E") {
    return semLimite(base, "Seu score ainda está muito baixo para cartão. Pague em dia e movimente a conta.");
  }

  // 1. Renda (ou faturamento) que o banco viu entrar de verdade na conta.
  const renda = empresa ? perfil.faturamentoCentavos : Math.max(perfil.rendaCentavos, perfil.salarioCentavos || 0);
  base.passos.push({ label: empresa ? "Faturamento médio por mês" : "Renda média por mês", value: reais(renda) });

  // 2. Multiplicador pelo score.
  const multiplicador = regra.multiplicador[faixa];
  let limite = renda * multiplicador;
  base.passos.push({ label: `Score ${score} (${NOME_FAIXA[faixa]}): ${String(multiplicador).replace(".", ",")}x`, value: reais(limite) });

  // 3. Tempo de casa ou de empresa.
  const meses = empresa ? perfil.mesesDeEmpresa : perfil.mesesDeCasa;
  const ajuste = ajusteDeTempo(meses);
  if (ajuste < 1) {
    limite *= ajuste;
    base.passos.push({
      label: `${empresa ? "Empresa" : "Conta"} com ${meses} ${meses === 1 ? "mês" : "meses"}: ${Math.round(ajuste * 100)}%`,
      value: reais(limite),
    });
  }

  // 4. Parcelas de empréstimo que já saem todo mês.
  const parcelas = perfil.parcelasAtivas?.total || 0;
  if (parcelas > 0) {
    limite -= parcelas;
    base.passos.push({ label: "Menos parcelas de empréstimo do mês", value: `- ${reais(parcelas)}` });
  }

  // 5. Limite inicial para quem está em dia mas ainda não movimentou muito.
  limite = Math.max(0, Math.floor(limite));
  if (limite < regra.limiteInicial) {
    limite = regra.limiteInicial;
    base.passos.push({ label: "Limite inicial (conta em dia)", value: reais(limite) });
  }

  // 6. Teto do banco e arredondamento.
  if (limite > regra.teto) {
    limite = regra.teto;
    base.passos.push({ label: "Teto do banco", value: reais(limite) });
  }
  limite = arredondarLimite(limite);

  const porTipo = Object.fromEntries(
    Object.entries(regra.tetoPorTipo).map(([tipo, teto]) => [tipo, Math.min(limite, teto)]),
  );
  return { ...base, disponivel: true, limiteTotal: limite, porTipo, motivo: null };
}

module.exports = { VERSAO, REGRAS, calcularLimiteCartao, ajusteDeTempo };
