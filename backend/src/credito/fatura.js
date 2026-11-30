// Regras da fatura do cartão de crédito (versão "parabon-fatura-v1").
//
// Funções puras (datas em texto AAAA-MM-DD, dinheiro em centavos inteiros), testáveis sozinhas.
//
// Como funciona, em linguagem de gente:
//   - A pessoa escolhe o dia do vencimento (1, 5, 10, 15, 20 ou 25). A fatura FECHA 7 dias antes.
//   - Compra feita antes do fechamento entra na fatura daquele mês; no dia do fechamento ou depois,
//     vai para a do mês seguinte (o famoso "melhor dia de compra" é o dia do fechamento).
//   - Compra parcelada (até 12x, sem juros para quem compra): cada parcela cai numa fatura seguida.
//     Os centavos que sobram da divisão vão na 1ª parcela, para o total bater certinho.
//   - Pagamento mínimo: 15% da fatura, no mínimo R$ 50 (ou a fatura inteira, se for menor que isso).
//   - Não pagou tudo até o vencimento: o que faltou vai para a próxima fatura ("rotativo") com
//       juros do rotativo (12,5% ao mês), IOF (0,38% + 0,0082% ao dia, por 30 dias) e,
//       se pagou menos que o mínimo, multa de 2% e juros de mora de 1% ao mês.
//     Lei 14.690/2023: juros e encargos do rotativo nunca passam de 100% da dívida original.
//     Aqui isso é garantido pelo teto em "encargosDoRotativo" (recebe o quanto já foi cobrado).

"use strict";

const VERSAO = "parabon-fatura-v1";

const DIAS_VENCIMENTO = [1, 5, 10, 15, 20, 25];
const DIAS_ANTES_DO_FECHAMENTO = 7;
const MAXIMO_PARCELAS = 12;
const MINIMO_PERCENTUAL = 0.15;
const MINIMO_VALOR = 5000; // R$ 50
const JUROS_ROTATIVO_MES = 0.125;
const IOF_FIXO = 0.0038;
const IOF_DIA = 0.000082;
const DIAS_DO_CICLO = 30;
const MULTA = 0.02;
const MORA_MES = 0.01;

function somarDias(iso, dias) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// "2026-11" + 2 -> "2027-01"
function somarMesesReferencia(referencia, meses) {
  const [ano, mes] = referencia.split("-").map(Number);
  const total = ano * 12 + (mes - 1) + meses;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

// Datas de uma fatura: vence no dia escolhido do mês da referência e fecha 7 dias antes.
// Dia que não existe no mês (ex.: 31) nunca acontece porque os dias permitidos vão até 25.
function datasDaFatura(referencia, diaVencimento) {
  const vencimento = `${referencia}-${String(diaVencimento).padStart(2, "0")}`;
  return { referencia, vencimento, fechamento: somarDias(vencimento, -DIAS_ANTES_DO_FECHAMENTO) };
}

// Em qual fatura cai uma compra feita em "dataIso".
function referenciaDaCompra(dataIso, diaVencimento) {
  let referencia = dataIso.slice(0, 7);
  // No máximo 2 voltas: a fatura deste mês ou a do próximo (ou a do outro, no fim do mês).
  for (let i = 0; i < 3; i += 1) {
    if (dataIso < datasDaFatura(referencia, diaVencimento).fechamento) return referencia;
    referencia = somarMesesReferencia(referencia, 1);
  }
  return referencia;
}

// Divide a compra em parcelas (centavos). A 1ª leva o que sobra da divisão.
function dividirEmParcelas(centavos, parcelas) {
  const base = Math.floor(centavos / parcelas);
  const resto = centavos - base * parcelas;
  return Array.from({ length: parcelas }, (_, i) => base + (i === 0 ? resto : 0));
}

// Onde cada parcela cai: [{ referencia, valor, numero, total }]
function planoDaCompra(dataIso, centavos, parcelas, diaVencimento) {
  const primeira = referenciaDaCompra(dataIso, diaVencimento);
  return dividirEmParcelas(centavos, parcelas).map((valor, i) => ({
    referencia: somarMesesReferencia(primeira, i),
    valor,
    numero: i + 1,
    total: parcelas,
  }));
}

function pagamentoMinimo(totalCentavos) {
  if (totalCentavos <= 0) return 0;
  return Math.min(totalCentavos, Math.max(MINIMO_VALOR, Math.round(totalCentavos * MINIMO_PERCENTUAL)));
}

// Encargos sobre o que faltou pagar. "jaCobrado" = juros e encargos já lançados desta dívida
// (para respeitar o teto de 100% da Lei 14.690/2023). Devolve centavos de cada encargo.
function encargosDoRotativo({ saldo, pagoNoCiclo, minimo, dividaOriginal = saldo, jaCobrado = 0 }) {
  if (saldo <= 0) return { juros: 0, iof: 0, multa: 0, mora: 0, total: 0 };
  let juros = Math.round(saldo * JUROS_ROTATIVO_MES);
  const iof = Math.round(saldo * (IOF_FIXO + IOF_DIA * DIAS_DO_CICLO));
  const abaixoDoMinimo = pagoNoCiclo < minimo;
  let multa = abaixoDoMinimo ? Math.round(saldo * MULTA) : 0;
  let mora = abaixoDoMinimo ? Math.round(saldo * MORA_MES) : 0;

  // Teto da lei: juros + multa + mora não passam de 100% da dívida original (o IOF é imposto, fica fora).
  const espaco = Math.max(0, dividaOriginal - jaCobrado);
  const pedidos = juros + multa + mora;
  if (pedidos > espaco) {
    const fator = espaco / pedidos;
    juros = Math.floor(juros * fator);
    multa = Math.floor(multa * fator);
    mora = Math.floor(mora * fator);
  }
  return { juros, iof, multa, mora, total: juros + iof + multa + mora };
}

module.exports = {
  VERSAO, DIAS_VENCIMENTO, DIAS_ANTES_DO_FECHAMENTO, MAXIMO_PARCELAS, JUROS_ROTATIVO_MES,
  somarDias, somarMesesReferencia, datasDaFatura, referenciaDaCompra, dividirEmParcelas, planoDaCompra,
  pagamentoMinimo, encargosDoRotativo,
};
