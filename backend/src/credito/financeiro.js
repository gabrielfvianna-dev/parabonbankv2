// Matemática financeira do crédito, como os bancos calculam (funções puras, valores em centavos).
//
// IOF (Decreto 6.306/2007, art. 7º):
//   alíquota diária sobre o valor de cada amortização x dias até o vencimento dela, limitado a 365 dias
//     pessoa física 0,0082% ao dia  |  pessoa jurídica 0,0041% ao dia
//   + alíquota adicional de 0,38% sobre o valor da operação.
//   O IOF é FINANCIADO: entra no valor financiado e é pago junto nas parcelas
//   (por isso o cálculo é repetido até o valor financiado parar de mudar).
//
// Tabela Price: parcelas iguais; em cada uma, juros = saldo x taxa e o resto amortiza o saldo.
//
// CET (Resolução CMN 3.517/2007): a taxa que iguala o que cai na conta ao valor presente
//   das parcelas, contando os dias corridos:  liberado = soma( parcela / (1 + CET_anual)^(dias/365) ).
//   CET mensal = (1 + CET_anual)^(1/12) - 1. Inclui juros e IOF: é o custo real.
//
// Quitação antecipada (CDC art. 52 §2º e Res. CMN 3.516/2007): cada parcela futura é trazida
//   a valor presente pela taxa do contrato, pelos dias que faltam; a diferença é o desconto.

"use strict";

const IOF_DIARIO = { PF: 0.000082, PJ: 0.000041 };
const IOF_ADICIONAL = 0.0038;
const MULTA_ATRASO = 0.02; // 2% (CDC art. 52 §1º)
const MORA_MENSAL = 0.01; // 1% ao mês, pro rata dia

// ------------------------------------------------------------ datas

// "AAAA-MM-DD" + k meses, no mesmo dia (ou no último dia do mês, como o MySQL faz).
function somarMeses(dataIso, meses) {
  const [ano, mes, dia] = dataIso.split("-").map(Number);
  const alvo = new Date(Date.UTC(ano, mes - 1 + meses, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(dia, ultimoDia));
  return alvo.toISOString().slice(0, 10);
}

function diasEntre(deIso, ateIso) {
  return Math.round((Date.parse(`${ateIso}T00:00:00Z`) - Date.parse(`${deIso}T00:00:00Z`)) / 86400000);
}

// ------------------------------------------------------------ Price

function parcelaPrice(valorCentavos, taxaPercentual, parcelas) {
  const i = taxaPercentual / 100;
  if (i === 0) return Math.ceil(valorCentavos / parcelas);
  const fator = (i * (1 + i) ** parcelas) / ((1 + i) ** parcelas - 1);
  return Math.ceil(valorCentavos * fator);
}

// Cronograma: para cada parcela, quanto é juros, quanto amortiza e o saldo que sobra.
// carencia (meses sem pagar, usada no capital de giro): os juros desse período são somados
// ao saldo (capitalizados) e a 1ª parcela vence em carencia + 1 meses.
function cronogramaPrice(financiadoCentavos, taxaPercentual, parcelas, dataContratoIso, carencia = 0) {
  const i = taxaPercentual / 100;
  const saldoInicial = Math.round(financiadoCentavos * (1 + i) ** carencia);
  const parcela = parcelaPrice(saldoInicial, taxaPercentual, parcelas);
  const linhas = [];
  let saldo = saldoInicial;
  for (let n = 1; n <= parcelas; n++) {
    const juros = Math.round(saldo * i);
    // A última parcela zera o saldo (absorve os centavos de arredondamento).
    const amortizacao = n === parcelas ? saldo : Math.min(parcela - juros, saldo);
    saldo -= amortizacao;
    linhas.push({
      numero: n,
      vencimento: somarMeses(dataContratoIso, n + carencia),
      parcela: n === parcelas ? amortizacao + juros : parcela,
      juros,
      amortizacao,
      saldo,
    });
  }
  return linhas;
}

// ------------------------------------------------------------ IOF

function iofSobre(cronograma, financiadoCentavos, dataContratoIso, tipoPessoa) {
  const diaria = IOF_DIARIO[tipoPessoa === "PJ" ? "PJ" : "PF"];
  let diario = 0;
  for (const linha of cronograma) {
    const dias = Math.min(diasEntre(dataContratoIso, linha.vencimento), 365);
    diario += linha.amortizacao * diaria * dias;
  }
  return Math.round(diario + financiadoCentavos * IOF_ADICIONAL);
}

// IOF financiado: financiado = liberado + IOF(financiado). Repete até estabilizar.
function financiarIof(liberadoCentavos, taxaPercentual, parcelas, dataContratoIso, tipoPessoa, carencia = 0) {
  let financiado = liberadoCentavos;
  let iof = 0;
  for (let rodada = 0; rodada < 30; rodada++) {
    const cronograma = cronogramaPrice(financiado, taxaPercentual, parcelas, dataContratoIso, carencia);
    const novoIof = iofSobre(cronograma, financiado, dataContratoIso, tipoPessoa);
    const novoFinanciado = liberadoCentavos + novoIof;
    if (novoFinanciado === financiado) return { iof: novoIof, financiado };
    financiado = novoFinanciado;
    iof = novoIof;
  }
  return { iof, financiado };
}

// ------------------------------------------------------------ CET

function cet(liberadoCentavos, cronograma, dataContratoIso) {
  const fluxos = cronograma.map((l) => ({ valor: l.parcela, anos: diasEntre(dataContratoIso, l.vencimento) / 365 }));
  const vp = (taxaAnual) => fluxos.reduce((s, f) => s + f.valor / (1 + taxaAnual) ** f.anos, 0);
  // Busca binária: quanto maior a taxa, menor o valor presente.
  let baixo = 0;
  let alto = 100; // 10.000% ao ano: teto de segurança
  for (let k = 0; k < 200; k++) {
    const meio = (baixo + alto) / 2;
    if (vp(meio) > liberadoCentavos) baixo = meio;
    else alto = meio;
  }
  const anual = (baixo + alto) / 2;
  return { anual: anual * 100, mensal: ((1 + anual) ** (1 / 12) - 1) * 100 };
}

const taxaAnualEquivalente = (taxaMensalPercentual) => ((1 + taxaMensalPercentual / 100) ** 12 - 1) * 100;
const arredondar = (n, casas = 2) => Math.round(n * 10 ** casas) / 10 ** casas;

// ------------------------------------------------------------ simulação completa

// Tudo o que o banco é obrigado a mostrar antes de contratar.
function simularCompleto({ liberadoCentavos, taxaMensal, parcelas, tipoPessoa, hojeIso, carencia = 0 }) {
  const { iof, financiado } = financiarIof(liberadoCentavos, taxaMensal, parcelas, hojeIso, tipoPessoa, carencia);
  const cronograma = cronogramaPrice(financiado, taxaMensal, parcelas, hojeIso, carencia);
  const total = cronograma.reduce((s, l) => s + l.parcela, 0);
  const custo = cet(liberadoCentavos, cronograma, hojeIso);
  return {
    liberado: liberadoCentavos,
    iof,
    financiado,
    carencia,
    parcela: cronograma[0].parcela,
    total,
    juros: total - financiado,
    taxaMensal,
    taxaAnual: arredondar(taxaAnualEquivalente(taxaMensal)),
    cetMensal: arredondar(custo.mensal),
    cetAnual: arredondar(custo.anual),
    dataContrato: hojeIso,
    primeiroVencimento: cronograma[0].vencimento,
    ultimoVencimento: cronograma[cronograma.length - 1].vencimento,
    cronograma,
  };
}

// ------------------------------------------------------------ antecipação de recebíveis

// A empresa recebe hoje o valor dos boletos que ainda vão vencer. Como no desconto bancário:
//   desconto de cada boleto = valor x taxa ao mês x (dias até o vencimento / 30)
//   IOF de empresa = 0,0041% ao dia sobre cada boleto (até 365 dias) + 0,38% sobre o total
//   valor liberado = soma dos boletos - descontos - IOF
// Cada boleto vira uma "parcela" com vencimento na data dele (débito automático).
function simularAntecipacao({ recebiveis, taxaMensal, hojeIso, tipoPessoa = "PJ" }) {
  const diaria = IOF_DIARIO[tipoPessoa === "PJ" ? "PJ" : "PF"];
  const ordenados = [...recebiveis].sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.id - b.id);
  let iofDiario = 0;
  let desconto = 0;
  const total = ordenados.reduce((s, r) => s + r.valor, 0);
  let saldo = total;
  const cronograma = ordenados.map((r, i) => {
    const dias = Math.max(1, diasEntre(hojeIso, r.vencimento));
    const descontoBoleto = Math.round(r.valor * (taxaMensal / 100) * (dias / 30));
    iofDiario += r.valor * diaria * Math.min(dias, 365);
    desconto += descontoBoleto;
    saldo -= r.valor;
    return {
      numero: i + 1, vencimento: r.vencimento, parcela: r.valor, juros: descontoBoleto,
      amortizacao: r.valor - descontoBoleto, saldo, recebivelId: r.id,
    };
  });
  const iof = Math.round(iofDiario + total * IOF_ADICIONAL);
  const liberado = total - desconto - iof;
  const custo = cet(liberado, cronograma, hojeIso);
  return {
    liberado,
    iof,
    financiado: liberado + iof,
    carencia: 0,
    desconto,
    parcela: cronograma[0]?.parcela || 0,
    total,
    juros: desconto,
    taxaMensal,
    taxaAnual: arredondar(taxaAnualEquivalente(taxaMensal)),
    cetMensal: arredondar(custo.mensal),
    cetAnual: arredondar(custo.anual),
    dataContrato: hojeIso,
    primeiroVencimento: cronograma[0]?.vencimento,
    ultimoVencimento: cronograma[cronograma.length - 1]?.vencimento,
    cronograma,
  };
}

// Taxa anual (ex.: Selic + 6% = 21% ao ano) -> taxa mensal equivalente em %, com 4 casas.
const mensalDeAnual = (anualPercentual) => arredondar(((1 + anualPercentual / 100) ** (1 / 12) - 1) * 100, 4);

// Maior valor liberado cuja parcela (com IOF financiado) cabe em "parcelaMaxima".
function maiorValorPelaParcela({ parcelaMaxima, taxaMensal, parcelas, tipoPessoa, hojeIso, carencia = 0 }) {
  if (parcelaMaxima <= 0) return 0;
  let baixo = 0;
  let alto = parcelaMaxima * parcelas; // sem juros nem IOF: teto impossível de passar
  while (alto - baixo > 1) {
    const meio = Math.floor((baixo + alto) / 2);
    const sim = simularCompleto({ liberadoCentavos: meio, taxaMensal, parcelas, tipoPessoa, hojeIso, carencia });
    if (sim.parcela <= parcelaMaxima) baixo = meio;
    else alto = meio;
  }
  return baixo;
}

// ------------------------------------------------------------ quitação antecipada e atraso

function encargosDeAtraso(valorCentavos, diasDeAtraso) {
  if (diasDeAtraso <= 0) return { multa: 0, juros: 0 };
  return {
    multa: Math.round(valorCentavos * MULTA_ATRASO),
    juros: Math.round((valorCentavos * MORA_MENSAL * diasDeAtraso) / 30),
  };
}

// parcelas: [{ id, valor (centavos), vencimento ("AAAA-MM-DD") }] ainda não pagas.
// Futuras: trazidas a valor presente pela taxa do contrato (desconto dos juros que não vão correr).
// Vencidas: valor cheio + multa e mora.
function saldoParaQuitar({ parcelas, taxaMensal, hojeIso }) {
  const i = taxaMensal / 100;
  const itens = parcelas.map((p) => {
    const dias = diasEntre(hojeIso, p.vencimento);
    if (dias <= 0) {
      const { multa, juros } = encargosDeAtraso(p.valor, -dias);
      return { id: p.id, valor: p.valor, pagar: p.valor + multa + juros, desconto: 0, multa, juros };
    }
    const presente = Math.round(p.valor / (1 + i) ** (dias / 30));
    return { id: p.id, valor: p.valor, pagar: presente, desconto: p.valor - presente, multa: 0, juros: 0 };
  });
  return {
    itens,
    total: itens.reduce((s, x) => s + x.pagar, 0),
    desconto: itens.reduce((s, x) => s + x.desconto, 0),
    semDesconto: itens.reduce((s, x) => s + x.valor + x.multa + x.juros, 0),
  };
}

module.exports = {
  IOF_DIARIO, IOF_ADICIONAL,
  somarMeses, diasEntre, parcelaPrice, cronogramaPrice, financiarIof, cet, taxaAnualEquivalente,
  simularCompleto, maiorValorPelaParcela, encargosDeAtraso, saldoParaQuitar,
  simularAntecipacao, mensalDeAnual,
};
