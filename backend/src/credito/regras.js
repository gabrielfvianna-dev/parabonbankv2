// Regras de crédito do Parabon Bank (versão "parabon-credito-v1").
//
// Funções puras: recebem números (em centavos) e devolvem números. Nada aqui lê o app
// ou o banco: quem chama busca o histórico real da conta (servicos/credito.js).
// Por isso ninguém consegue "escolher" o próprio limite: renda, histórico e tempo de casa
// vêm só das movimentações registradas.
//
// As 3 referências pedidas:
//   1. Quão bem paga   parcelas e cobranças pagas em dia x com atraso x em atraso agora
//   2. Quanto ganha    média do que entrou na conta nos últimos 3 meses (Pix e cobranças
//                      recebidas de OUTRAS pessoas; depósito de teste e empréstimo não contam)
//   3. Tempo de casa   meses desde a abertura da conta mais antiga
//
// Comprometimento: as parcelas de todos os empréstimos juntos não passam de 30% da renda.
// No consignado CLT, a parcela também não passa de 30% do salário (desconto em folha).

"use strict";

const financeiro = require("./financeiro");

const VERSAO = "parabon-credito-v4"; // v4: Pronampe e antecipação de recebíveis; // v3: capital de giro (empresa) com carência; v2: IOF e CET

const hoje = () => {
  const agora = new Date();
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
};
const MARGEM = 0.3; // 30% da renda / do salário

const PESSOAL = {
  prazoMinimo: 2,
  prazoMaximo: 24,
  valorMinimo: 10000, // R$ 100,00
  // Taxa mensal (%) por faixa de score: quem paga melhor paga menos juros.
  taxaPorFaixa: { A: 2.99, B: 3.99, C: 5.49, D: 7.49 },
  // Teto do limite em "rendas mensais" por faixa (ex.: B pode até 3x a renda).
  rendasPorFaixa: { A: 4, B: 3, C: 2, D: 1 },
};

const CONSIGNADO = {
  prazoMinimo: 6,
  prazoMaximo: 48,
  valorMinimo: 10000,
  taxaBoa: 1.79, // score B ou melhor
  taxaPadrao: 2.29,
  tetoEmSalarios: 10,
};

// Capital de giro (conta empresarial): dinheiro para o dia a dia da empresa (estoque, folha, contas).
// O limite olha o FATURAMENTO (o que a empresa recebeu de terceiros nos últimos 6 meses),
// a regularidade das vendas, o tempo de empresa (abertura do CNPJ), o tempo de conta e os pagamentos.
const CAPITAL_GIRO = {
  prazoMinimo: 3,
  prazoMaximo: 36,
  carenciaMaxima: 3, // até 3 meses sem pagar (juros capitalizados)
  valorMinimo: 50000, // R$ 500,00
  taxaPorFaixa: { A: 1.69, B: 2.19, C: 2.89, D: 3.79 },
  faturamentosPorFaixa: { A: 4, B: 3, C: 2, D: 1 }, // teto em "faturamentos mensais"
  mesesMinimosComVenda: 3, // vendas em pelo menos 3 dos últimos 6 meses
};

// Pronampe (linha do governo para micro e pequenas empresas): juros de Selic + 6% ao ano,
// prazo longo e carência maior. Só para empresa com faturamento anual de até R$ 4,8 milhões.
// O limite é de até 30% do faturamento do ano (aqui: 12 x a média mensal dos últimos 6 meses).
const PRONAMPE = {
  prazoMinimo: 12,
  prazoMaximo: 72,
  carenciaMaxima: 12,
  valorMinimo: 100000, // R$ 1.000,00
  spreadAnual: 6, // Selic + 6% ao ano
  selicPadrao: 15, // % ao ano; o serviço usa SELIC_ANUAL do .env quando houver
  faturamentoAnualMaximo: 480000000, // R$ 4,8 milhões
  percentualDoFaturamentoAnual: 0.3,
  mesesMinimosDeEmpresa: 6,
};

// Antecipação de recebíveis: a empresa recebe hoje o valor dos boletos que emitiu e ainda vão vencer
// (até 90 dias). Taxa de desconto ao mês por faixa de score; o limite são os próprios boletos.
const ANTECIPACAO = {
  taxaPorFaixa: { A: 1.49, B: 1.89, C: 2.49, D: 3.29 },
  diasMaximos: 90,
  valorMinimo: 10000, // R$ 100,00 em boletos
};

// ------------------------------------------------------------ matemática financeira

// Parcela fixa (tabela Price): valor presente, taxa mensal em %, número de parcelas -> centavos.
function parcelaPrice(valorCentavos, taxaPercentual, parcelas) {
  const i = taxaPercentual / 100;
  if (i === 0) return Math.ceil(valorCentavos / parcelas);
  const fator = (i * (1 + i) ** parcelas) / ((1 + i) ** parcelas - 1);
  return Math.ceil(valorCentavos * fator); // arredonda para cima: o banco não perde centavo
}

// Quanto dá para pegar emprestado pagando no máximo "parcela" por mês (inverso da Price).
function valorPorParcela(parcelaCentavos, taxaPercentual, parcelas) {
  if (parcelaCentavos <= 0) return 0;
  const i = taxaPercentual / 100;
  if (i === 0) return parcelaCentavos * parcelas;
  return Math.floor((parcelaCentavos * ((1 + i) ** parcelas - 1)) / (i * (1 + i) ** parcelas));
}

// Arredonda para baixo em múltiplos de R$ 10,00.
const arredondarLimite = (centavos) => Math.max(0, Math.floor(centavos / 1000) * 1000);

// ------------------------------------------------------------ score

// historico: { emDia, atrasadasPagas, emAtraso }  (parcelas + cobranças)
function calcularScore({ historico, mesesDeCasa, rendaCentavos }) {
  let score = 500;
  const pagas = historico.emDia + historico.atrasadasPagas;
  if (pagas > 0) {
    score += Math.round(200 * (historico.emDia / pagas) - 100 * (historico.atrasadasPagas / pagas));
  } else {
    score += 50; // sem histórico: nem bônus cheio, nem punição
  }
  score -= 150 * Math.min(historico.emAtraso, 3);
  score += Math.round((150 * Math.min(mesesDeCasa, 24)) / 24);
  score += Math.round(150 * Math.min(rendaCentavos / 500000, 1)); // renda de R$ 5.000 já pontua tudo
  return Math.max(0, Math.min(1000, score));
}

// Score da empresa: pagamentos + tempo de empresa + regularidade e tamanho do faturamento + tempo de conta.
function calcularScoreEmpresa({ historico, mesesDeEmpresa, mesesComFaturamento, faturamentoCentavos, mesesDeCasa }) {
  let score = 450;
  const pagas = historico.emDia + historico.atrasadasPagas;
  if (pagas > 0) {
    score += Math.round(200 * (historico.emDia / pagas) - 100 * (historico.atrasadasPagas / pagas));
  } else {
    score += 50;
  }
  score -= 150 * Math.min(historico.emAtraso, 3);
  score += Math.round((150 * Math.min(mesesDeEmpresa, 36)) / 36); // empresa com 3 anos já pontua tudo
  score += Math.round((150 * Math.min(mesesComFaturamento, 6)) / 6); // vendeu todo mês
  score += Math.round(100 * Math.min(faturamentoCentavos / 5000000, 1)); // R$ 50 mil por mês pontua tudo
  score += Math.round((50 * Math.min(mesesDeCasa, 12)) / 12);
  return Math.max(0, Math.min(1000, score));
}

function faixaDoScore(score) {
  if (score >= 800) return "A";
  if (score >= 650) return "B";
  if (score >= 500) return "C";
  if (score >= 350) return "D";
  return "E";
}

const NOME_FAIXA = { A: "Excelente", B: "Bom", C: "Regular", D: "Baixo", E: "Muito baixo" };

// ------------------------------------------------------------ ofertas

// Recebe o retrato da conta e devolve o que pode ser contratado agora.
// perfil: { tipoPessoa, rendaCentavos, salarioCentavos, empregadorId, mesesDeCasa,
//           historico, parcelasAtivas: { total, consignado }, consignadoEmAtraso }
function calcularOfertas(perfil) {
  if (perfil.tipoPessoa === "PJ") return calcularOfertasEmpresa(perfil);

  const score = calcularScore(perfil);
  const faixa = faixaDoScore(score);
  const margemTotal = Math.floor(perfil.rendaCentavos * MARGEM) - perfil.parcelasAtivas.total;

  return {
    versao: VERSAO,
    score,
    faixa,
    nomeFaixa: NOME_FAIXA[faixa],
    margemTotal: Math.max(0, margemTotal),
    pessoal: ofertaPessoal(perfil, faixa, margemTotal),
    consignado: ofertaConsignado(perfil, score, margemTotal),
    capitalGiro: semOferta("Capital de giro é para conta empresarial (CNPJ).", regrasCapitalGiro()),
    pronampe: semOferta("Pronampe é para empresas (CNPJ).", regrasPronampe()),
    antecipacao: semOferta("Antecipação de recebíveis é para empresas (CNPJ).", { recebiveis: [] }),
  };
}

// Empresa: só capital de giro. A margem é 30% do faturamento médio.
function calcularOfertasEmpresa(perfil) {
  const score = calcularScoreEmpresa(perfil);
  const faixa = faixaDoScore(score);
  const margemTotal = Math.floor(perfil.faturamentoCentavos * MARGEM) - perfil.parcelasAtivas.total;
  const paraEmpresa = "Para empresas, use o capital de giro.";
  return {
    versao: VERSAO,
    score,
    faixa,
    nomeFaixa: NOME_FAIXA[faixa],
    margemTotal: Math.max(0, margemTotal),
    pessoal: semOferta(paraEmpresa, { prazoMinimo: PESSOAL.prazoMinimo, prazoMaximo: PESSOAL.prazoMaximo }),
    consignado: semOferta(paraEmpresa, { prazoMinimo: CONSIGNADO.prazoMinimo, prazoMaximo: CONSIGNADO.prazoMaximo }),
    capitalGiro: ofertaCapitalGiro(perfil, faixa, margemTotal),
    pronampe: ofertaPronampe(perfil, faixa, margemTotal),
    antecipacao: ofertaAntecipacao(perfil, faixa),
  };
}

const regrasPronampe = () => ({
  prazoMinimo: PRONAMPE.prazoMinimo,
  prazoMaximo: PRONAMPE.prazoMaximo,
  carenciaMaxima: PRONAMPE.carenciaMaxima,
});

function ofertaPronampe(perfil, faixa, margemTotal) {
  const regras = regrasPronampe();
  const selic = perfil.selicAnual ?? PRONAMPE.selicPadrao;
  const taxaAnual = selic + PRONAMPE.spreadAnual;
  const extra = { ...regras, taxaAnualContratual: taxaAnual };
  const faturamentoAnual = perfil.faturamentoCentavos * 12;
  if (perfil.historico.emAtraso > 0) return semOferta("A empresa tem pagamento em atraso. Regularize para liberar o crédito.", extra);
  if (perfil.mesesDeEmpresa < PRONAMPE.mesesMinimosDeEmpresa) {
    return semOferta("O Pronampe exige empresa com pelo menos 6 meses de CNPJ.", extra);
  }
  if (perfil.mesesComFaturamento < CAPITAL_GIRO.mesesMinimosComVenda) {
    return semOferta(`A empresa precisa ter vendas em pelo menos ${CAPITAL_GIRO.mesesMinimosComVenda} dos últimos 6 meses.`, extra);
  }
  if (faturamentoAnual > PRONAMPE.faturamentoAnualMaximo) {
    return semOferta("O Pronampe é para empresas com faturamento de até R$ 4,8 milhões por ano.", extra);
  }
  if (faixa === "E") return semOferta("O score da empresa ainda está muito baixo para o Pronampe.", extra);
  if (margemTotal <= 0) return semOferta("As parcelas atuais já usam 30% do faturamento da empresa.", extra);

  const taxa = financeiro.mensalDeAnual(taxaAnual);
  const porMargem = financeiro.maiorValorPelaParcela({
    parcelaMaxima: margemTotal, taxaMensal: taxa, parcelas: PRONAMPE.prazoMaximo,
    tipoPessoa: "PJ", hojeIso: perfil.hojeIso || hoje(),
  });
  const limite = arredondarLimite(Math.min(porMargem, faturamentoAnual * PRONAMPE.percentualDoFaturamentoAnual));
  if (limite < PRONAMPE.valorMinimo) return semOferta("O limite ficou abaixo do mínimo de R$ 1.000,00.", extra);
  return { disponivel: true, limite, taxaMensal: taxa, parcelaMaxima: margemTotal, ...extra, motivo: null };
}

function ofertaAntecipacao(perfil, faixa) {
  const recebiveis = perfil.recebiveis || [];
  const extra = { recebiveis, prazoMinimo: 1, prazoMaximo: recebiveis.length || 1 };
  if (perfil.historico.emAtraso > 0) return semOferta("A empresa tem pagamento em atraso. Regularize para liberar o crédito.", extra);
  if (faixa === "E") return semOferta("O score da empresa ainda está muito baixo para antecipar recebíveis.", extra);
  if (!recebiveis.length) {
    return semOferta(
      `Não há boletos para antecipar. Emita boletos em "Cobrar" com vencimento em até ${ANTECIPACAO.diasMaximos} dias.`,
      extra,
    );
  }
  const limite = recebiveis.reduce((s, r) => s + r.valor, 0);
  return { disponivel: true, limite, taxaMensal: ANTECIPACAO.taxaPorFaixa[faixa], ...extra, motivo: null };
}

// Simula a antecipação dos boletos escolhidos (ids). Sem ids = todos os disponíveis.
function simularAntecipacao(oferta, ids, { hojeIso = hoje() } = {}) {
  if (!oferta.disponivel) return { erro: oferta.motivo };
  const escolhidos = ids && ids.length
    ? oferta.recebiveis.filter((r) => ids.includes(r.id))
    : oferta.recebiveis;
  if (ids && ids.length && escolhidos.length !== new Set(ids).size) {
    return { erro: "Algum boleto escolhido não está disponível para antecipação." };
  }
  if (!escolhidos.length) return { erro: "Escolha pelo menos um boleto." };
  const total = escolhidos.reduce((s, r) => s + r.valor, 0);
  if (total < ANTECIPACAO.valorMinimo) return { erro: "O mínimo para antecipar é R$ 100,00 em boletos." };
  const sim = financeiro.simularAntecipacao({ recebiveis: escolhidos, taxaMensal: oferta.taxaMensal, hojeIso, tipoPessoa: "PJ" });
  if (sim.liberado <= 0) return { erro: "Com esses boletos, o desconto fica maior que o valor. Escolha outros." };
  return sim;
}

const regrasCapitalGiro = () => ({
  prazoMinimo: CAPITAL_GIRO.prazoMinimo,
  prazoMaximo: CAPITAL_GIRO.prazoMaximo,
  carenciaMaxima: CAPITAL_GIRO.carenciaMaxima,
});

function ofertaCapitalGiro(perfil, faixa, margemTotal) {
  const regras = regrasCapitalGiro();
  if (perfil.historico.emAtraso > 0) return semOferta("A empresa tem pagamento em atraso. Regularize para liberar o crédito.", regras);
  if (perfil.mesesComFaturamento < CAPITAL_GIRO.mesesMinimosComVenda) {
    return semOferta(
      `A empresa precisa ter recebido vendas (Pix ou boletos) em pelo menos ${CAPITAL_GIRO.mesesMinimosComVenda} dos últimos 6 meses. Hoje: ${perfil.mesesComFaturamento}.`,
      regras,
    );
  }
  if (faixa === "E") return semOferta("O score da empresa ainda está muito baixo para o capital de giro.", regras);
  if (margemTotal <= 0) return semOferta("As parcelas atuais já usam 30% do faturamento da empresa.", regras);

  const taxa = CAPITAL_GIRO.taxaPorFaixa[faixa];
  let faturamentos = CAPITAL_GIRO.faturamentosPorFaixa[faixa];
  if (perfil.mesesDeEmpresa < 6) faturamentos = Math.min(faturamentos, 1); // empresa nova
  if (perfil.mesesDeCasa < 3) faturamentos = Math.min(faturamentos, 2); // conta nova no banco
  const porMargem = financeiro.maiorValorPelaParcela({
    parcelaMaxima: margemTotal, taxaMensal: taxa, parcelas: CAPITAL_GIRO.prazoMaximo,
    tipoPessoa: "PJ", hojeIso: perfil.hojeIso || hoje(),
  });
  const limite = arredondarLimite(Math.min(porMargem, perfil.faturamentoCentavos * faturamentos));
  if (limite < CAPITAL_GIRO.valorMinimo) return semOferta("O limite ficou abaixo do mínimo de R$ 500,00.", regras);

  return { disponivel: true, limite, taxaMensal: taxa, parcelaMaxima: margemTotal, ...regras, motivo: null };
}

function semOferta(motivo, extra = {}) {
  return { disponivel: false, limite: 0, motivo, ...extra };
}

function ofertaPessoal(perfil, faixa, margemTotal) {
  const regras = { prazoMinimo: PESSOAL.prazoMinimo, prazoMaximo: PESSOAL.prazoMaximo };
  if (perfil.historico.emAtraso > 0) return semOferta("Você tem pagamento em atraso. Regularize para liberar o crédito.", regras);
  if (perfil.rendaCentavos <= 0) {
    return semOferta("Ainda não há dinheiro entrando na sua conta nos últimos 3 meses (Pix ou cobranças recebidas).", regras);
  }
  if (faixa === "E") return semOferta("Seu score ainda está muito baixo para o empréstimo pessoal.", regras);
  if (margemTotal <= 0) return semOferta("Suas parcelas atuais já usam 30% da sua renda.", regras);

  const taxa = PESSOAL.taxaPorFaixa[faixa];
  let rendas = PESSOAL.rendasPorFaixa[faixa];
  if (perfil.mesesDeCasa < 3) rendas = Math.min(rendas, 1); // conta nova: no máximo 1 renda
  // Maior valor que cai na conta cuja parcela (com IOF financiado) ainda cabe nos 30%.
  const porMargem = financeiro.maiorValorPelaParcela({
    parcelaMaxima: margemTotal, taxaMensal: taxa, parcelas: PESSOAL.prazoMaximo,
    tipoPessoa: perfil.tipoPessoa, hojeIso: perfil.hojeIso || hoje(),
  });
  const limite = arredondarLimite(Math.min(porMargem, perfil.rendaCentavos * rendas));
  if (limite < PESSOAL.valorMinimo) return semOferta("Seu limite ficou abaixo do mínimo de R$ 100,00.", regras);

  return { disponivel: true, limite, taxaMensal: taxa, parcelaMaxima: margemTotal, ...regras, motivo: null };
}

function ofertaConsignado(perfil, score, margemTotal) {
  const regras = { prazoMinimo: CONSIGNADO.prazoMinimo, prazoMaximo: CONSIGNADO.prazoMaximo };
  if (perfil.tipoPessoa === "PJ") return semOferta("Consignado CLT é só para conta pessoal (CPF).", regras);
  if (!perfil.salarioCentavos || !perfil.empregadorId) {
    return semOferta(
      "Para o consignado CLT, seu salário precisa cair nesta conta, pago por uma empresa (CNPJ), nos últimos 3 meses.",
      regras,
    );
  }
  if (perfil.consignadoEmAtraso > 0) return semOferta("Há parcela do consignado em atraso.", regras);

  const margemSalario = Math.floor(perfil.salarioCentavos * MARGEM) - perfil.parcelasAtivas.consignado;
  const margem = Math.min(margemSalario, margemTotal);
  if (margem <= 0) return semOferta("Sua margem consignável de 30% já está toda usada.", regras);

  const taxa = score >= 650 ? CONSIGNADO.taxaBoa : CONSIGNADO.taxaPadrao;
  const porMargem = financeiro.maiorValorPelaParcela({
    parcelaMaxima: margem, taxaMensal: taxa, parcelas: CONSIGNADO.prazoMaximo,
    tipoPessoa: perfil.tipoPessoa, hojeIso: perfil.hojeIso || hoje(),
  });
  const limite = arredondarLimite(Math.min(porMargem, perfil.salarioCentavos * CONSIGNADO.tetoEmSalarios));
  if (limite < CONSIGNADO.valorMinimo) return semOferta("Seu limite ficou abaixo do mínimo de R$ 100,00.", regras);

  return {
    disponivel: true, limite, taxaMensal: taxa, parcelaMaxima: margem, empregadorId: perfil.empregadorId,
    salarioConsiderado: perfil.salarioCentavos, ...regras, motivo: null,
  };
}

// ------------------------------------------------------------ simulação

// Confere um pedido contra a oferta e devolve a simulação COMPLETA (IOF, CET, cronograma),
// ou { erro }. valorCentavos = o que a pessoa quer receber na conta.
function simular(oferta, valorCentavos, parcelas, { tipoPessoa = "PF", hojeIso = hoje(), carencia = 0 } = {}) {
  if (!oferta.disponivel) return { erro: oferta.motivo };
  if (!Number.isInteger(parcelas) || parcelas < oferta.prazoMinimo || parcelas > oferta.prazoMaximo) {
    return { erro: `Escolha de ${oferta.prazoMinimo} a ${oferta.prazoMaximo} parcelas.` };
  }
  const maximaCarencia = oferta.carenciaMaxima || 0;
  if (!Number.isInteger(carencia) || carencia < 0 || carencia > maximaCarencia) {
    return { erro: maximaCarencia ? `A carência vai de 0 a ${maximaCarencia} meses.` : "Este crédito não tem carência." };
  }
  const minimo = tipoPessoa === "PJ" ? CAPITAL_GIRO.valorMinimo : 10000;
  if (valorCentavos < minimo) return { erro: `O valor mínimo é R$ ${(minimo / 100).toFixed(2).replace(".", ",")}.` };
  if (valorCentavos > oferta.limite) return { erro: "O valor passa do limite disponível." };
  const sim = financeiro.simularCompleto({
    liberadoCentavos: valorCentavos, taxaMensal: oferta.taxaMensal, parcelas, tipoPessoa, hojeIso, carencia,
  });
  if (sim.parcela > oferta.parcelaMaxima) {
    const base = tipoPessoa === "PJ" ? "do faturamento" : "da sua renda";
    return { erro: `Com ${parcelas} parcelas${carencia ? ` e ${carencia} meses de carência` : ""}, cada uma passa de 30% ${base}. Aumente as parcelas ou diminua o valor.` };
  }
  return sim;
}

// ------------------------------------------------------------ atraso

// Parcela paga depois do vencimento: multa de 2% + juros de mora de 1% ao mês (pro rata dia).
const encargosDeAtraso = financeiro.encargosDeAtraso;

module.exports = {
  VERSAO, MARGEM, PESSOAL, CONSIGNADO, CAPITAL_GIRO, PRONAMPE, ANTECIPACAO,
  parcelaPrice, valorPorParcela, arredondarLimite,
  calcularScore, calcularScoreEmpresa, faixaDoScore, calcularOfertas, simular, simularAntecipacao, encargosDeAtraso, hoje,
};
