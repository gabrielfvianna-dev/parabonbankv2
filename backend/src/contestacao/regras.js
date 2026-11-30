// Regras de contestação e de contexto (anotação) das saídas (versão "parabon-contestacao-v1").
//
// Funções puras: dizem SE uma saída pode ser contestada, com QUAIS motivos, até QUANDO e em quantos
// dias o banco responde. Quem chama (servicos/contestacoes.js) busca a movimentação real no banco.
//
// Como no mercado brasileiro:
//   COMPRA_CARTAO  chargeback: até 90 dias da compra, resposta em até 30 dias.
//                  "Não reconheço" = possível fraude: o cartão é bloqueado na hora e entra um crédito
//                  provisório na fatura enquanto o banco analisa. Duplicada também ganha crédito provisório.
//   PIX            MED - Mecanismo Especial de Devolução (Banco Central, Res. BCB 103/2021): só para golpe,
//                  fraude ou falha operacional; até 80 dias do Pix; análise em até 7 dias. Arrependimento
//                  ou "mandei para a pessoa errada por engano" NÃO entram no MED (aí é falar com quem recebeu).
//   BOLETO         não reconhecido, boleto falso (golpe), valor errado ou pago duas vezes: até 90 dias.
//                  Boleto de parcela de empréstimo não se contesta aqui (é a sua dívida com o banco).
//   OUTRA          cobrança indevida ou valor errado em tarifa, mensalidade de seguro ou parcela: até 90 dias.

"use strict";

const VERSAO = "parabon-contestacao-v1";

const TIPOS = {
  COMPRA_CARTAO: {
    nome: "Compra no cartão",
    prazoDias: 90,
    respostaDias: 30,
    motivos: {
      NAO_RECONHECO: { nome: "Não reconheço esta compra", provisorio: true, bloqueiaCartao: true },
      DUPLICADA: { nome: "Fui cobrado duas vezes", provisorio: true },
      VALOR_DIFERENTE: { nome: "O valor está diferente do combinado" },
      NAO_RECEBI: { nome: "Paguei e não recebi o produto ou serviço" },
      CANCELEI: { nome: "Cancelei a compra e não fui reembolsado" },
    },
  },
  PIX: {
    nome: "Pix enviado (MED)",
    prazoDias: 80,
    respostaDias: 7,
    motivos: {
      GOLPE: { nome: "Caí em um golpe" },
      NAO_RECONHECO: { nome: "Não fui eu que fiz este Pix" },
      FALHA_OPERACIONAL: { nome: "Erro do banco ou do app" },
    },
  },
  BOLETO: {
    nome: "Boleto pago",
    prazoDias: 90,
    respostaDias: 10,
    motivos: {
      BOLETO_FALSO: { nome: "O boleto era falso (golpe)" },
      NAO_RECONHECO: { nome: "Não reconheço este pagamento" },
      VALOR_ERRADO: { nome: "Paguei um valor errado" },
      PAGO_DUAS_VEZES: { nome: "Paguei duas vezes" },
    },
  },
  OUTRA: {
    nome: "Cobrança na conta",
    prazoDias: 90,
    respostaDias: 10,
    motivos: {
      COBRANCA_INDEVIDA: { nome: "Cobrança que não devia acontecer" },
      VALOR_ERRADO: { nome: "Valor cobrado errado" },
    },
  },
};

// Tipo de contestação de cada tipo de movimentação. Entradas, pagamento de fatura e quitação
// (que a própria pessoa decidiu fazer) não se contestam.
const TIPO_DA_TRANSACAO = {
  PIX_ENVIADO: "PIX",
  PAGAMENTO: "BOLETO",
  COBRANCA_PAGA: "BOLETO",
  TARIFA: "OUTRA",
  SEGURO_PREMIO: "OUTRA",
  EMPRESTIMO_PARCELA: "OUTRA",
  CONTESTACAO_DEBITO: "OUTRA",
};

// Etiquetas do contexto (anotação).
const ETIQUETAS = {
  TRABALHO: "Trabalho", CASA: "Casa", FAMILIA: "Família", ALIMENTACAO: "Alimentação", TRANSPORTE: "Transporte",
  SAUDE: "Saúde", LAZER: "Lazer", EDUCACAO: "Educação", PRESENTE: "Presente", CONTAS: "Contas", OUTROS: "Outros",
};
const NOTA_MAXIMA = 140;

const diasEntre = (de, ate) => Math.floor((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);
function somarDias(iso, dias) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Dá para contestar? Devolve { pode, motivo (se não pode), tipo, ate (último dia) }.
// item: { tipo: "COMPRA_CARTAO" | tipo da transação, data: AAAA-MM-DD, saida: bool, deParcela: bool }
function elegibilidade(item, hojeIso) {
  const tipo = item.tipo === "COMPRA_CARTAO" ? "COMPRA_CARTAO" : TIPO_DA_TRANSACAO[item.tipo];
  if (!tipo || item.saida === false) return { pode: false, motivo: "Esta movimentação não pode ser contestada." };
  if (tipo === "BOLETO" && item.deParcela) {
    return { pode: false, motivo: "Parcela de empréstimo não se contesta aqui. Veja na tela do empréstimo." };
  }
  const regra = TIPOS[tipo];
  const ate = somarDias(item.data, regra.prazoDias);
  if (hojeIso > ate) return { pode: false, motivo: `O prazo para contestar (${regra.prazoDias} dias) já passou.`, tipo };
  return { pode: true, tipo, ate, regra };
}

// Confere o pedido. Devolve { erros } ou os dados prontos.
function validarPedido({ tipo, motivo, relato, valorCentavos, maximoCentavos }) {
  const regra = TIPOS[tipo];
  const erros = {};
  const infoMotivo = regra?.motivos[motivo];
  if (!infoMotivo) erros.reason = "Escolha o motivo.";
  const texto = String(relato ?? "").trim().replace(/\s+/g, " ");
  if (texto.length < 15) erros.description = "Conte com mais detalhes o que aconteceu (pelo menos 15 letras).";
  if (texto.length > 500) erros.description = "Use no máximo 500 caracteres.";
  if (valorCentavos === null || !Number.isInteger(valorCentavos) || valorCentavos <= 0) erros.amount = "Informe o valor contestado.";
  else if (valorCentavos > maximoCentavos) erros.amount = "O valor contestado não pode passar do valor da movimentação.";
  if (Object.keys(erros).length) return { erros };
  return { motivo, infoMotivo, relato: texto, valor: valorCentavos };
}

const prazoResposta = (tipo, hojeIso) => somarDias(hojeIso, TIPOS[tipo].respostaDias);

// Contexto: etiqueta da lista (ou nenhuma) e nota curta (ou nenhuma).
function validarContexto({ etiqueta, nota }) {
  const erros = {};
  if (etiqueta !== null && etiqueta !== undefined && etiqueta !== "" && !ETIQUETAS[etiqueta]) erros.tag = "Etiqueta inválida.";
  const texto = String(nota ?? "").trim().replace(/\s+/g, " ");
  if (texto.length > NOTA_MAXIMA) erros.note = `Use no máximo ${NOTA_MAXIMA} caracteres.`;
  if (Object.keys(erros).length) return { erros };
  return { etiqueta: etiqueta || null, nota: texto || null };
}

module.exports = {
  VERSAO, TIPOS, TIPO_DA_TRANSACAO, ETIQUETAS, NOTA_MAXIMA,
  elegibilidade, validarPedido, prazoResposta, validarContexto, diasEntre, somarDias,
};
