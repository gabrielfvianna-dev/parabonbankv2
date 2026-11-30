// Regras dos seguros do Parabon Bank (versão "parabon-seguros-v1").
//
// Funções puras: recebem o pedido e o retrato do cliente (idade, tipo de conta) e devolvem a cotação
// em centavos inteiros. Quem chama (servicos/seguros.js) busca os dados reais no banco: o app nunca
// manda o preço, só as escolhas (capital, plano, aparelho...). O preço é sempre recalculado aqui.
//
// Regras gerais (como no mercado brasileiro):
//   - Mensalidade = prêmio líquido + IOF. IOF-Seguros: 0,38% no seguro de vida e 7,38% nos demais.
//   - Arrependimento: cancelar em até 7 dias da contratação devolve tudo o que foi pago (CDC, art. 49).
//   - Depois disso, cancela quando quiser, sem multa; a cobertura vai até o cancelamento.
//   - Mensalidade não paga: a cobertura fica SUSPENSA; com 60 dias sem pagar, a apólice é cancelada.
//
// Produtos:
//   VIDA        (conta CPF) capital de R$ 20 mil a R$ 200 mil. Preço por mil reais de capital,
//               conforme a idade (18 a 70 anos). Plano Completo soma invalidez por acidente (+30%).
//               Carência de 90 dias para morte natural; acidente cobre desde o primeiro dia.
//   CELULAR     (conta CPF) aparelho de R$ 500 a R$ 15 mil, IMEI válido (15 dígitos com dígito de Luhn).
//               Básico: roubo e furto qualificado (0,9% do valor por mês). Completo: + quebra acidental
//               (1,4% por mês, carência de 30 dias para quebra). Franquia: 20% (roubo) e 25% (quebra).
//               Até 3 aparelhos por pessoa; o mesmo IMEI não pode ter dois seguros ativos.
//   CARTAO_PIX  (CPF e CNPJ) protege Pix, compras e saques feitos sob coação (sequestro relâmpago) e
//               transações feitas com o celular roubado ou furtado (até 48 h antes do aviso ao banco).
//               Preço fixo por faixa de cobertura. Sem franquia, sem carência. Um por cliente.
//   EMPRESA     (conta CNPJ) patrimônio de R$ 20 mil a R$ 2 milhões. Incêndio é obrigatória; roubo,
//               danos elétricos e responsabilidade civil são opcionais. Taxa ao ano sobre o patrimônio,
//               dividida por 12. Franquia de 10% do prejuízo (mínimo R$ 1.000). Um por empresa.

"use strict";

const { luhnValido } = require("../utils/cartao");

const VERSAO = "parabon-seguros-v1";

const IOF = { VIDA: 0.0038, OUTROS: 0.0738 };
const DIAS_ARREPENDIMENTO = 7;
const DIAS_ATE_CANCELAR_SEM_PAGAMENTO = 60;

const reais = (centavos) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const VIDA = {
  nome: "Seguro de vida",
  pessoas: ["PF"],
  capitais: [2000000, 5000000, 10000000, 20000000], // R$ 20, 50, 100 e 200 mil
  idadeMinima: 18,
  idadeMaxima: 70,
  // Reais por mês para cada R$ 1.000 de capital, por faixa de idade.
  taxaPorMil: [
    { ate: 29, taxa: 0.1 },
    { ate: 39, taxa: 0.14 },
    { ate: 49, taxa: 0.28 },
    { ate: 59, taxa: 0.6 },
    { ate: 70, taxa: 1.3 },
  ],
  adicionalCompleto: 0.3,
  premioMinimo: 990, // R$ 9,90
  carenciaMorteNatural: 90,
  maximoBeneficiarios: 5,
};

const CELULAR = {
  nome: "Seguro celular",
  pessoas: ["PF"],
  valorMinimo: 50000, // R$ 500
  valorMaximo: 1500000, // R$ 15 mil
  taxaMensal: { BASICO: 0.009, COMPLETO: 0.014 },
  franquiaRoubo: 0.2,
  franquiaQuebra: 0.25,
  carenciaQuebra: 30,
  maximoAparelhos: 3,
};

const CARTAO_PIX = {
  nome: "Seguro cartão e Pix",
  pessoas: ["PF", "PJ"],
  // capital (centavos) -> prêmio líquido mensal (centavos)
  tabela: {
    PF: { 200000: 690, 500000: 1190, 1000000: 1990 },
    PJ: { 500000: 1190, 1000000: 1990, 2000000: 3490 },
  },
};

const EMPRESA = {
  nome: "Seguro empresa",
  pessoas: ["PJ"],
  capitalMinimo: 2000000, // R$ 20 mil
  capitalMaximo: 200000000, // R$ 2 milhões
  // Taxa ao ano sobre o patrimônio.
  coberturas: {
    INCENDIO: { nome: "Incêndio, raio e explosão", taxaAnual: 0.0012, obrigatoria: true },
    ROUBO: { nome: "Roubo e furto qualificado de bens", taxaAnual: 0.0025 },
    DANOS_ELETRICOS: { nome: "Danos elétricos", taxaAnual: 0.0008 },
    RESPONSABILIDADE_CIVIL: { nome: "Responsabilidade civil (danos a terceiros)", taxaAnual: 0.001 },
  },
  premioMinimo: 2990, // R$ 29,90
  franquiaPercentual: 0.1,
  franquiaMinima: 100000, // R$ 1.000
};

const PRODUTOS = { VIDA, CELULAR, CARTAO_PIX, EMPRESA };

// Eventos que podem ser acionados (sinistro), por produto, com a carência de cada um em dias.
// Morte não é acionada pelo app: quem pede são os beneficiários, pela central.
const EVENTOS = {
  VIDA: { INVALIDEZ_ACIDENTE: { nome: "Invalidez por acidente", carencia: 0, plano: "COMPLETO" } },
  CELULAR: {
    ROUBO: { nome: "Roubo", carencia: 0 },
    FURTO_QUALIFICADO: { nome: "Furto qualificado", carencia: 0 },
    QUEBRA: { nome: "Quebra acidental", carencia: CELULAR.carenciaQuebra, plano: "COMPLETO" },
  },
  CARTAO_PIX: {
    COACAO: { nome: "Pix ou compra sob coação", carencia: 0 },
    CELULAR_ROUBADO: { nome: "Transações após roubo do celular", carencia: 0 },
  },
  EMPRESA: {
    INCENDIO: { nome: "Incêndio, raio ou explosão", carencia: 0, cobertura: "INCENDIO" },
    ROUBO: { nome: "Roubo ou furto qualificado", carencia: 0, cobertura: "ROUBO" },
    DANOS_ELETRICOS: { nome: "Danos elétricos", carencia: 0, cobertura: "DANOS_ELETRICOS" },
    RESPONSABILIDADE_CIVIL: { nome: "Dano a terceiros", carencia: 0, cobertura: "RESPONSABILIDADE_CIVIL" },
  },
};

const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));

// Idade completa em uma data (AAAA-MM-DD).
function idadeEm(nascimentoIso, hojeIso) {
  if (!nascimentoIso) return null;
  const [an, mn, dn] = nascimentoIso.slice(0, 10).split("-").map(Number);
  const [ah, mh, dh] = hojeIso.split("-").map(Number);
  let idade = ah - an;
  if (mh < mn || (mh === mn && dh < dn)) idade -= 1;
  return idade;
}

// Valor do app (número ou texto com vírgula) -> centavos. null se inválido.
function centavosDe(valor) {
  if (typeof valor !== "number" && typeof valor !== "string") return null;
  const texto = String(valor).trim().replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(texto)) return null;
  const [r, c = "0"] = texto.split(".");
  return Number(r) * 100 + Number(c.padEnd(2, "0"));
}

const textoLimpo = (valor, max) => String(valor ?? "").trim().replace(/\s+/g, " ").slice(0, max);

// Fecha a cotação: IOF e total, sempre em centavos inteiros.
function fechar(produto, base) {
  const aliquota = produto === "VIDA" ? IOF.VIDA : IOF.OUTROS;
  const iof = Math.round(base.premioLiquido * aliquota);
  return { ...base, produto, aliquotaIof: aliquota, iof, premioTotal: base.premioLiquido + iof, versao: VERSAO };
}

// ------------------------------------------------------------ cotação de cada produto

function cotarVida(pedido, cliente) {
  const erros = {};
  const idade = idadeEm(cliente.nascimento, cliente.hoje);
  if (idade === null) return { erros: { product: "Seu cadastro não tem data de nascimento." } };
  if (idade < VIDA.idadeMinima || idade > VIDA.idadeMaxima) {
    return { erros: { product: `O seguro de vida é para quem tem de ${VIDA.idadeMinima} a ${VIDA.idadeMaxima} anos.` } };
  }
  const capital = centavosDe(pedido.coverage);
  if (!VIDA.capitais.includes(capital)) erros.coverage = "Escolha um dos valores de cobertura.";
  const plano = pedido.plan === "COMPLETO" ? "COMPLETO" : pedido.plan === "BASICO" ? "BASICO" : null;
  if (!plano) erros.plan = "Escolha o plano.";

  // Beneficiários: opcional (sem ninguém, vale a lei: herdeiros legais). Com alguém, as partes somam 100%.
  const lista = Array.isArray(pedido.beneficiaries) ? pedido.beneficiaries : [];
  const beneficiarios = lista.map((b) => ({
    nome: textoLimpo(b?.name, 80),
    parentesco: textoLimpo(b?.relationship, 30),
    percentual: Number(b?.percent),
  }));
  if (beneficiarios.length > VIDA.maximoBeneficiarios) erros.beneficiaries = `No máximo ${VIDA.maximoBeneficiarios} beneficiários.`;
  else if (beneficiarios.length) {
    const invalido = beneficiarios.some((b) => b.nome.length < 3 || !/^[\p{L} '.-]+$/u.test(b.nome)
      || !Number.isInteger(b.percentual) || b.percentual < 1 || b.percentual > 100);
    const soma = beneficiarios.reduce((s, b) => s + (Number.isInteger(b.percentual) ? b.percentual : 0), 0);
    if (invalido) erros.beneficiaries = "Confira nome e porcentagem (número inteiro) de cada beneficiário.";
    else if (soma !== 100) erros.beneficiaries = `As porcentagens somam ${soma}%. Precisam somar 100%.`;
  }
  if (Object.keys(erros).length) return { erros };

  const taxa = VIDA.taxaPorMil.find((f) => idade <= f.ate).taxa * (plano === "COMPLETO" ? 1 + VIDA.adicionalCompleto : 1);
  const premioLiquido = Math.max(VIDA.premioMinimo, Math.round((capital / 100000) * taxa * 100));
  return fechar("VIDA", {
    plano,
    capital,
    premioLiquido,
    franquia: null,
    coberturas: [
      { nome: "Morte (natural ou por acidente)", valor: capital },
      ...(plano === "COMPLETO" ? [{ nome: "Invalidez permanente por acidente", valor: capital }] : []),
    ],
    carencias: [`Morte natural: ${VIDA.carenciaMorteNatural} dias. Acidente: cobre desde o primeiro dia.`],
    franquiaTexto: "Sem franquia.",
    resumoTaxa: `Idade ${idade} anos: R$ ${taxa.toFixed(2).replace(".", ",")} por mês a cada R$ 1.000 de cobertura`,
    detalhes: {
      idade,
      beneficiarios: beneficiarios.length ? beneficiarios : null, // null = herdeiros legais
    },
  });
}

function cotarCelular(pedido) {
  const erros = {};
  const valor = centavosDe(pedido.deviceValue);
  if (valor === null || valor < CELULAR.valorMinimo || valor > CELULAR.valorMaximo) {
    erros.deviceValue = `O aparelho precisa valer de ${reais(CELULAR.valorMinimo)} a ${reais(CELULAR.valorMaximo)}.`;
  }
  const modelo = textoLimpo(pedido.deviceModel, 40);
  if (modelo.length < 2) erros.deviceModel = "Informe o modelo do celular.";
  const imei = String(pedido.imei ?? "").replace(/\D/g, "");
  if (imei.length !== 15 || !luhnValido(imei)) erros.imei = "IMEI inválido. Disque *#06# no celular para ver o seu.";
  const plano = pedido.plan === "COMPLETO" ? "COMPLETO" : pedido.plan === "BASICO" ? "BASICO" : null;
  if (!plano) erros.plan = "Escolha o plano.";
  if (Object.keys(erros).length) return { erros };

  const premioLiquido = Math.round(valor * CELULAR.taxaMensal[plano]);
  const franquiaRoubo = Math.round(valor * CELULAR.franquiaRoubo);
  return fechar("CELULAR", {
    plano,
    capital: valor,
    premioLiquido,
    franquia: franquiaRoubo,
    coberturas: [
      { nome: "Roubo e furto qualificado", valor },
      ...(plano === "COMPLETO" ? [{ nome: "Quebra acidental (tela, líquidos, queda)", valor }] : []),
    ],
    carencias: plano === "COMPLETO" ? [`Quebra acidental: ${CELULAR.carenciaQuebra} dias.`] : ["Sem carência."],
    franquiaTexto: plano === "COMPLETO"
      ? `Roubo/furto: ${reais(franquiaRoubo)} (20%). Quebra: ${reais(Math.round(valor * CELULAR.franquiaQuebra))} (25%).`
      : `Roubo/furto: ${reais(franquiaRoubo)} (20% do valor do aparelho).`,
    resumoTaxa: `${String(CELULAR.taxaMensal[plano] * 100).replace(".", ",")}% do valor do aparelho por mês`,
    detalhes: { modelo, imei, valorAparelho: valor },
    bem: imei, // vira índice cego (HMAC) para não ter dois seguros do mesmo aparelho
  });
}

function cotarCartaoPix(pedido, cliente) {
  const tabela = CARTAO_PIX.tabela[cliente.tipoPessoa];
  const capital = centavosDe(pedido.coverage);
  if (!(capital in tabela)) return { erros: { coverage: "Escolha um dos valores de cobertura." } };
  return fechar("CARTAO_PIX", {
    plano: "UNICO",
    capital,
    premioLiquido: tabela[capital],
    franquia: null,
    coberturas: [
      { nome: "Pix, compras e saques feitos sob coação", valor: capital },
      { nome: "Transações com o celular roubado ou furtado (até 48 h antes do aviso)", valor: capital },
    ],
    carencias: ["Sem carência."],
    franquiaTexto: "Sem franquia.",
    resumoTaxa: "Preço fixo pela faixa de cobertura",
    detalhes: {},
  });
}

function cotarEmpresa(pedido) {
  const erros = {};
  const capital = centavosDe(pedido.coverage);
  if (capital === null || capital < EMPRESA.capitalMinimo || capital > EMPRESA.capitalMaximo) {
    erros.coverage = `O patrimônio precisa ser de ${reais(EMPRESA.capitalMinimo)} a ${reais(EMPRESA.capitalMaximo)}.`;
  }
  // Incêndio entra sempre; as outras só se a pessoa marcou.
  const pedidas = new Set(Array.isArray(pedido.coverages) ? pedido.coverages : []);
  const escolhidas = Object.keys(EMPRESA.coberturas).filter((c) => EMPRESA.coberturas[c].obrigatoria || pedidas.has(c));

  const e = pedido.address || {};
  const endereco = {
    cep: String(e.zipCode ?? "").replace(/\D/g, ""),
    logradouro: textoLimpo(e.street, 80),
    numero: textoLimpo(e.number, 10),
    cidade: textoLimpo(e.city, 60),
    uf: String(e.state ?? "").trim().toUpperCase(),
  };
  if (endereco.cep.length !== 8) erros.zipCode = "CEP com 8 números.";
  if (endereco.logradouro.length < 3) erros.street = "Informe a rua do estabelecimento.";
  if (!endereco.numero) erros.number = "Informe o número.";
  if (endereco.cidade.length < 2) erros.city = "Informe a cidade.";
  if (!UFS.has(endereco.uf)) erros.state = "UF inválida (ex.: SP).";
  if (Object.keys(erros).length) return { erros };

  const taxaAnual = escolhidas.reduce((s, c) => s + EMPRESA.coberturas[c].taxaAnual, 0);
  const premioLiquido = Math.max(EMPRESA.premioMinimo, Math.round((capital * taxaAnual) / 12));
  return fechar("EMPRESA", {
    plano: escolhidas.length === Object.keys(EMPRESA.coberturas).length ? "COMPLETO" : "PERSONALIZADO",
    capital,
    premioLiquido,
    franquia: EMPRESA.franquiaMinima,
    coberturas: escolhidas.map((c) => ({ codigo: c, nome: EMPRESA.coberturas[c].nome, valor: capital })),
    carencias: ["Sem carência."],
    franquiaTexto: `10% do prejuízo, no mínimo ${reais(EMPRESA.franquiaMinima)}.`,
    resumoTaxa: `${(taxaAnual * 100).toFixed(2).replace(".", ",")}% do patrimônio ao ano, dividido em 12`,
    detalhes: { endereco, coberturas: escolhidas },
  });
}

const COTAR = { VIDA: cotarVida, CELULAR: cotarCelular, CARTAO_PIX: cotarCartaoPix, EMPRESA: cotarEmpresa };

// cliente: { tipoPessoa: "PF" | "PJ", nascimento: "AAAA-MM-DD", hoje: "AAAA-MM-DD" }
// Devolve { erros } ou a cotação completa.
function cotar(produto, pedido, cliente) {
  const regra = PRODUTOS[produto];
  if (!regra) return { erros: { product: "Escolha um seguro." } };
  if (!regra.pessoas.includes(cliente.tipoPessoa)) {
    return { erros: { product: cliente.tipoPessoa === "PJ" ? "Este seguro é para conta pessoal (CPF)." : "Este seguro é para conta empresarial (CNPJ)." } };
  }
  return COTAR[produto](pedido || {}, cliente);
}

// O menor preço de cada produto (para a vitrine: "a partir de R$ X/mês").
function aPartirDe(produto, cliente) {
  const tentativas = {
    VIDA: { coverage: VIDA.capitais[0] / 100, plan: "BASICO" },
    CELULAR: { deviceValue: CELULAR.valorMinimo / 100, deviceModel: "Celular", imei: "490154203237518", plan: "BASICO" },
    CARTAO_PIX: { coverage: Math.min(...Object.keys(CARTAO_PIX.tabela[cliente.tipoPessoa] || { 0: 0 }).map(Number)) / 100 },
    EMPRESA: { coverage: EMPRESA.capitalMinimo / 100, address: { zipCode: "01001000", street: "Rua", number: "1", city: "Cidade", state: "SP" } },
  };
  const c = cotar(produto, tentativas[produto], cliente);
  return c.erros ? { disponivel: false, motivo: Object.values(c.erros)[0] } : { disponivel: true, premioTotal: c.premioTotal };
}

// Pedido de sinistro: confere evento, data (dentro da vigência e fora da carência) e valor.
// apolice: { produto, plano, capital, inicio, coberturas (EMPRESA) }
function validarSinistro(apolice, pedido, hojeIso) {
  const evento = EVENTOS[apolice.produto]?.[pedido?.event];
  if (!evento) return { erros: { event: "Escolha o que aconteceu." } };
  if (evento.plano && apolice.plano !== evento.plano) return { erros: { event: "Seu plano não cobre esse evento." } };
  if (evento.cobertura && !apolice.coberturas.includes(evento.cobertura)) {
    return { erros: { event: "Essa cobertura não foi contratada." } };
  }

  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(pedido.date ?? "").trim());
  const data = m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  if (!data || Number.isNaN(Date.parse(`${data}T00:00:00`))) return { erros: { date: "Data no formato DD-MM-AAAA." } };
  if (data > hojeIso) return { erros: { date: "A data não pode ser no futuro." } };
  if (data < apolice.inicio) return { erros: { date: "Aconteceu antes do seguro começar." } };
  const fimCarencia = somarDias(apolice.inicio, evento.carencia);
  if (data < fimCarencia) {
    return { erros: { date: `Esse evento tem carência até ${fimCarencia.split("-").reverse().join("/")}.` } };
  }

  const descricao = textoLimpo(pedido.description, 500);
  if (descricao.length < 10) return { erros: { description: "Conte o que aconteceu (pelo menos 10 letras)." } };

  let valor = null;
  if (pedido.amount !== undefined && pedido.amount !== null && pedido.amount !== "") {
    valor = centavosDe(pedido.amount);
    if (valor === null || valor <= 0) return { erros: { amount: "Valor inválido." } };
    if (valor > apolice.capital) return { erros: { amount: `O máximo coberto é ${reais(apolice.capital)}.` } };
  }
  // Cartão e Pix e empresa precisam do valor do prejuízo.
  if (valor === null && (apolice.produto === "CARTAO_PIX" || apolice.produto === "EMPRESA")) {
    return { erros: { amount: "Informe o valor do prejuízo." } };
  }
  return { evento: pedido.event, nomeEvento: evento.nome, data, descricao, valor };
}

// Quanto o banco paga num sinistro aprovado (já tirando a franquia).
function indenizacao(apolice, sinistro) {
  if (apolice.produto === "VIDA") return apolice.capital;
  if (apolice.produto === "CELULAR") {
    const franquia = sinistro.evento === "QUEBRA" ? CELULAR.franquiaQuebra : CELULAR.franquiaRoubo;
    return apolice.capital - Math.round(apolice.capital * franquia);
  }
  if (apolice.produto === "CARTAO_PIX") return Math.min(sinistro.valor, apolice.capital);
  const prejuizo = Math.min(sinistro.valor, apolice.capital);
  const franquia = Math.max(EMPRESA.franquiaMinima, Math.round(prejuizo * EMPRESA.franquiaPercentual));
  return Math.max(0, prejuizo - franquia);
}

// Vida e celular acabam depois de indenizados (o bem/capital foi pago por inteiro).
const encerraAoIndenizar = (produto) => produto === "VIDA" || produto === "CELULAR";

function somarDias(iso, dias) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

module.exports = {
  VERSAO, IOF, DIAS_ARREPENDIMENTO, DIAS_ATE_CANCELAR_SEM_PAGAMENTO, PRODUTOS, EVENTOS, VIDA, CELULAR, CARTAO_PIX, EMPRESA,
  cotar, aPartirDe, validarSinistro, indenizacao, encerraAoIndenizar, idadeEm, somarDias,
};
