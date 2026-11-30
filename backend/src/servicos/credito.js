// Crédito: limite, simulação, contratação e parcelas de todos os produtos.
//
// O limite é sempre recalculado aqui, a partir do banco (ver credito/regras.js).
// O app só pede "quero X em N parcelas" (ou "estes boletos"): valor, taxa e parcela são conferidos
// de novo na contratação, com a conta travada. Ninguém escolhe o próprio limite, saldo ou salário.
//
// Pessoa (CPF):
//   Pessoal         a pessoa paga cada parcela no app (com senha). Atraso gera multa e juros.
//   Consignado CLT  desconto automático no vencimento (tarefas/consignado.js), como na folha.
// Empresa (CNPJ):
//   Capital de giro           Price, carência até 3 meses, débito automático.
//   Pronampe                  Selic + 6% ao ano, até 72 parcelas, carência até 12 meses, débito automático.
//   Antecipação de recebíveis recebe hoje os boletos que vão vencer; cada boleto vira uma parcela.

"use strict";

const { consultar, transacao } = require("../db");
const { config } = require("../config");
const boleto = require("../utils/boleto");
const boletosParcelas = require("./boletosParcelas");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { centavosParaTexto, centavosParaReais, textoParaCentavos, valorDoAppParaCentavos } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const regras = require("../credito/regras");
const financeiro = require("../credito/financeiro");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const clientes = require("./clientes");
const movimentacao = require("./movimentacao");

const TIPOS = {
  PESSOAL: "PESSOAL", CONSIGNADO: "CONSIGNADO_CLT", CAPITAL_GIRO: "CAPITAL_GIRO", PRONAMPE: "PRONAMPE", ANTECIPACAO: "ANTECIPACAO",
};

// Como o app chama cada tipo, e o nome em português.
const TIPO_APP = {
  PESSOAL: "PERSONAL", CONSIGNADO_CLT: "PAYROLL", CAPITAL_GIRO: "WORKING_CAPITAL", PRONAMPE: "PRONAMPE", ANTECIPACAO: "RECEIVABLES",
};
const TIPO_DO_APP = Object.fromEntries(Object.entries(TIPO_APP).map(([tipo, app]) => [app, tipo]));
const NOMES = {
  PESSOAL: "Empréstimo pessoal", CONSIGNADO_CLT: "Consignado CLT", CAPITAL_GIRO: "Capital de giro",
  PRONAMPE: "Pronampe", ANTECIPACAO: "Antecipação de recebíveis",
};

// Consignado e capital de giro são descontados sozinhos da conta no vencimento.
// Pronampe e antecipação também (a antecipação é paga no vencimento de cada boleto antecipado).
const DEBITO_AUTOMATICO = [TIPOS.CONSIGNADO, TIPOS.CAPITAL_GIRO, TIPOS.PRONAMPE, TIPOS.ANTECIPACAO];
const CAMPO_CONTRATO = "contrato_emprestimo"; // nome do campo na criptografia (entra na cifra)

// ------------------------------------------------------------ retrato da conta

async function idsDasContas(clienteId) {
  const linhas = await consultar(
    "SELECT conta_id FROM titularidade WHERE cliente_id = ? AND data_fim IS NULL",
    [clienteId],
  );
  return linhas.map((l) => Number(l.conta_id));
}

// Tudo o que o cálculo usa, lido do banco. Nada vem do app.
async function perfilDoCliente(clienteId) {
  const linhaCliente = await clientes.buscarLinha(clienteId);
  const minhas = await idsDasContas(clienteId);
  if (!minhas.length) throw new ErroApi(404, "Você não tem uma conta ativa.");

  const [
    [pixRecebido], [cobrancasRecebidas], salarios, [parcelasHist], [cobrancasHist], [casa], ativas, [consignadoAtraso],
    faturamentoPix, faturamentoBoletos,
  ] = await Promise.all([
    // Quanto ganha (1/2): Pix recebido de contas que NÃO são suas, nos últimos 90 dias.
    consultar(
      `SELECT COALESCE(SUM(valor), 0) AS total FROM pix
        WHERE conta_destino_id IN (?) AND conta_origem_id NOT IN (?) AND status = 'CONCLUIDO'
          AND data_hora >= NOW() - INTERVAL 90 DAY`,
      [minhas, minhas],
    ),
    // Quanto ganha (2/2): cobranças que outras pessoas pagaram para você.
    consultar(
      `SELECT COALESCE(SUM(valor), 0) AS total FROM cobranca
        WHERE emissor_cliente_id = ? AND status = 'PAGA' AND paga_em >= NOW() - INTERVAL 90 DAY`,
      [clienteId],
    ),
    // Salário CLT: Pix vindo de uma empresa (CNPJ), separado em 3 janelas de 30 dias.
    consultar(
      `SELECT e.id AS empregador_id, FLOOR(DATEDIFF(NOW(), p.data_hora) / 30) AS janela, SUM(p.valor) AS total
         FROM pix p
         JOIN titularidade o ON o.conta_id = p.conta_origem_id AND o.data_fim IS NULL
         JOIN cliente e ON e.id = o.cliente_id AND e.tipo_pessoa = 'PJ'
        WHERE p.conta_destino_id IN (?) AND p.status = 'CONCLUIDO'
          AND p.data_hora >= NOW() - INTERVAL 90 DAY AND e.id <> ?
        GROUP BY e.id, janela`,
      [minhas, clienteId],
    ),
    // Quão bem paga (1/2): parcelas de empréstimos.
    consultar(
      `SELECT COALESCE(SUM(p.status = 'PAGA' AND p.pagamento <= p.vencimento), 0) AS em_dia,
              COALESCE(SUM(p.status = 'PAGA' AND p.pagamento > p.vencimento), 0) AS atrasadas_pagas,
              COALESCE(SUM(p.status IN ('ABERTA','ATRASADA') AND p.vencimento < CURDATE()), 0) AS em_atraso
         FROM parcela_emprestimo p JOIN emprestimo e ON e.id = p.emprestimo_id
        WHERE e.cliente_id = ?`,
      [clienteId],
    ),
    // Quão bem paga (2/2): cobranças que você recebeu para pagar.
    consultar(
      `SELECT COALESCE(SUM(status = 'PAGA' AND DATE(paga_em) <= vencimento), 0) AS em_dia,
              COALESCE(SUM(status = 'PAGA' AND DATE(paga_em) > vencimento), 0) AS atrasadas_pagas,
              COALESCE(SUM(status = 'PENDENTE' AND vencimento < CURDATE()), 0) AS em_atraso
         FROM cobranca WHERE pagador_cliente_id = ? AND emissor_cliente_id IS NOT NULL`,
      [clienteId],
    ),
    // Tempo de casa: conta mais antiga.
    consultar(
      `SELECT COALESCE(TIMESTAMPDIFF(MONTH, MIN(c.data_abertura), NOW()), 0) AS meses
         FROM conta c WHERE c.id IN (?)`,
      [minhas],
    ),
    // Parcelas que já comprometem a renda (empréstimos em andamento).
    // A antecipação não entra: ela é paga pelos próprios boletos que foram antecipados.
    consultar(
      `SELECT tipo, COALESCE(SUM(valor_parcela), 0) AS total FROM emprestimo
        WHERE cliente_id = ? AND status = 'CONTRATADO' AND tipo <> ? GROUP BY tipo`,
      [clienteId, TIPOS.ANTECIPACAO],
    ),
    consultar(
      `SELECT COUNT(*) AS total FROM parcela_emprestimo p JOIN emprestimo e ON e.id = p.emprestimo_id
        WHERE e.cliente_id = ? AND e.tipo = ? AND p.status IN ('ABERTA','ATRASADA') AND p.vencimento < CURDATE()`,
      [clienteId, TIPOS.CONSIGNADO],
    ),
    // Faturamento da empresa (capital de giro): o que entrou de terceiros nos últimos 6 meses,
    // separado em 6 janelas de 30 dias para medir a regularidade das vendas.
    consultar(
      `SELECT FLOOR(DATEDIFF(NOW(), data_hora) / 30) AS janela, SUM(valor) AS total FROM pix
        WHERE conta_destino_id IN (?) AND conta_origem_id NOT IN (?) AND status = 'CONCLUIDO'
          AND data_hora >= NOW() - INTERVAL 180 DAY
        GROUP BY janela`,
      [minhas, minhas],
    ),
    consultar(
      `SELECT FLOOR(DATEDIFF(NOW(), paga_em) / 30) AS janela, SUM(valor) AS total FROM cobranca
        WHERE emissor_cliente_id = ? AND status = 'PAGA' AND paga_em >= NOW() - INTERVAL 180 DAY
        GROUP BY janela`,
      [clienteId],
    ),
  ]);

  // Faturamento: total dos 6 meses / 6; meses com venda = janelas com algum valor.
  const porJanela = new Map();
  for (const linha of [...faturamentoPix, ...faturamentoBoletos]) {
    const janela = Number(linha.janela);
    if (janela > 5) continue;
    porJanela.set(janela, (porJanela.get(janela) || 0) + textoParaCentavos(linha.total));
  }
  const faturamento = Math.floor([...porJanela.values()].reduce((s, v) => s + v, 0) / 6);
  const mesesComFaturamento = [...porJanela.values()].filter((v) => v > 0).length;

  // Tempo de empresa: na conta PJ, data_nascimento guarda a data de abertura do CNPJ.
  const abertura = String(linhaCliente.data_nascimento || "").slice(0, 10);
  const mesesDeEmpresa = abertura
    ? Math.max(0, Math.floor((Date.now() - Date.parse(`${abertura}T00:00:00`)) / (30.44 * 86400000)))
    : 0;

  const renda = Math.floor(
    (textoParaCentavos(pixRecebido.total) + textoParaCentavos(cobrancasRecebidas.total)) / 3,
  );

  // Empregador = empresa que pagou nas 3 janelas (todo mês). Salário = média por mês.
  const porEmpregador = new Map();
  for (const linha of salarios) {
    if (Number(linha.janela) > 2) continue;
    const dados = porEmpregador.get(linha.empregador_id) || { janelas: new Set(), total: 0 };
    dados.janelas.add(Number(linha.janela));
    dados.total += textoParaCentavos(linha.total);
    porEmpregador.set(linha.empregador_id, dados);
  }
  let salario = 0;
  let empregadorId = null;
  for (const [id, dados] of porEmpregador) {
    if (dados.janelas.size === 3 && Math.floor(dados.total / 3) > salario) {
      salario = Math.floor(dados.total / 3);
      empregadorId = Number(id);
    }
  }

  const parcelasAtivas = { total: 0, consignado: 0 };
  for (const linha of ativas) {
    const valor = textoParaCentavos(linha.total);
    parcelasAtivas.total += valor;
    if (linha.tipo === TIPOS.CONSIGNADO) parcelasAtivas.consignado += valor;
  }

  const historico = {
    emDia: Number(parcelasHist.em_dia) + Number(cobrancasHist.em_dia),
    atrasadasPagas: Number(parcelasHist.atrasadas_pagas) + Number(cobrancasHist.atrasadas_pagas),
    emAtraso: Number(parcelasHist.em_atraso) + Number(cobrancasHist.em_atraso),
  };

  return {
    linhaCliente,
    tipoPessoa: linhaCliente.tipo_pessoa || "PF",
    rendaCentavos: renda,
    salarioCentavos: salario,
    empregadorId,
    mesesDeCasa: Number(casa.meses),
    historico,
    parcelasAtivas,
    consignadoEmAtraso: Number(consignadoAtraso.total),
    faturamentoCentavos: faturamento,
    mesesComFaturamento,
    mesesDeEmpresa,
    selicAnual: config.credito.selicAnual,
    recebiveis: linhaCliente.tipo_pessoa === "PJ" ? await recebiveisDisponiveis(clienteId) : [],
  };
}

// Boletos que a empresa emitiu, ainda em aberto, que vencem de amanhã até 90 dias e não foram antecipados.
async function recebiveisDisponiveis(clienteId) {
  let linhas;
  try {
    linhas = await consultar(
      `SELECT c.id, c.codigo, c.valor, DATE_FORMAT(c.vencimento, '%Y-%m-%d') AS vencimento,
              p.nome_completo, p.nome_social
         FROM cobranca c JOIN cliente p ON p.id = c.pagador_cliente_id
        WHERE c.emissor_cliente_id = ? AND c.status = 'PENDENTE' AND c.antecipacao_emprestimo_id IS NULL
          AND c.linha_digitavel IS NOT NULL
          AND c.vencimento > CURDATE() AND c.vencimento <= CURDATE() + INTERVAL ? DAY
        ORDER BY c.vencimento, c.id LIMIT 50`,
      [clienteId, regras.ANTECIPACAO.diasMaximos],
    );
  } catch (erro) {
    if (erro.code === "ER_BAD_FIELD_ERROR") return []; // migração 008 ainda não aplicada
    throw erro;
  }
  return linhas.map((l) => ({
    id: Number(l.id), codigo: l.codigo, valor: textoParaCentavos(l.valor), vencimento: l.vencimento,
    pagador: l.nome_social || l.nome_completo,
  }));
}

function ofertaParaApp(oferta) {
  return {
    available: oferta.disponivel,
    limit: centavosParaReais(oferta.limite),
    monthlyRate: oferta.taxaMensal ?? null,
    maxInstallment: oferta.parcelaMaxima ? centavosParaReais(oferta.parcelaMaxima) : null,
    minInstallments: oferta.prazoMinimo,
    maxInstallments: oferta.prazoMaximo,
    maxGracePeriod: oferta.carenciaMaxima || 0,
    reason: oferta.motivo,
  };
}

// GET /api/credito/limite: o limite e o porquê (as 3 referências), para a tela.
async function limite(usuario) {
  const perfil = await perfilDoCliente(usuario.clienteId);
  const ofertas = regras.calcularOfertas(perfil);

  // Guarda a análise (histórico do que o banco ofereceu e por quê).
  await consultar(
    `INSERT INTO analise_credito (cliente_id, score, classificacao_risco, limite_sugerido, status, motivo, versao_algoritmo)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [usuario.clienteId, ofertas.score, ofertas.faixa,
      centavosParaTexto(Math.max(ofertas.pessoal.limite, ofertas.consignado.limite, ofertas.capitalGiro.limite)),
      ofertas.pessoal.disponivel || ofertas.consignado.disponivel || ofertas.capitalGiro.disponivel ? "APROVADA" : "REPROVADA",
      ((perfil.tipoPessoa === "PJ" ? ofertas.capitalGiro.motivo : ofertas.pessoal.motivo) || "").slice(0, 255) || null,
      ofertas.versao],
  );

  return {
    score: ofertas.score,
    scoreBand: ofertas.faixa,
    scoreBandName: ofertas.nomeFaixa,
    personType: perfil.tipoPessoa,
    factors: {
      monthlyIncome: centavosParaReais(perfil.rendaCentavos),
      cltSalary: perfil.salarioCentavos ? centavosParaReais(perfil.salarioCentavos) : null,
      monthsAsClient: perfil.mesesDeCasa,
      paidOnTime: perfil.historico.emDia,
      paidLate: perfil.historico.atrasadasPagas,
      overdueNow: perfil.historico.emAtraso,
      committedPerMonth: centavosParaReais(perfil.parcelasAtivas.total),
      freeMarginPerMonth: centavosParaReais(ofertas.margemTotal),
      // Só da empresa (capital de giro):
      monthlyRevenue: centavosParaReais(perfil.faturamentoCentavos),
      monthsWithSales: perfil.mesesComFaturamento,
      companyAgeMonths: perfil.mesesDeEmpresa,
    },
    personal: ofertaParaApp(ofertas.pessoal),
    payroll: ofertaParaApp(ofertas.consignado),
    workingCapital: ofertaParaApp(ofertas.capitalGiro),
    pronampe: { ...ofertaParaApp(ofertas.pronampe), yearlyContractRate: ofertas.pronampe.taxaAnualContratual ?? null },
    // Antecipação: o limite são os boletos; a tela mostra cada um para a empresa escolher.
    receivables: {
      ...ofertaParaApp(ofertas.antecipacao),
      boletos: (ofertas.antecipacao.recebiveis || []).map((r) => ({
        id: r.id, code: r.codigo, amount: centavosParaReais(r.valor), dueDate: formatar.data(r.vencimento), payer: r.pagador,
      })),
    },
  };
}

// ------------------------------------------------------------ simular e contratar

function lerPedido(corpo) {
  const erros = {};
  const tipo = TIPO_DO_APP[corpo?.type] || null;
  if (!tipo) erros.type = "Escolha o tipo de crédito.";

  // Antecipação: o pedido são os boletos escolhidos (valor e datas vêm deles, não do app).
  if (tipo === TIPOS.ANTECIPACAO) {
    const ids = Array.isArray(corpo?.boletoIds) ? corpo.boletoIds : [];
    if (ids.length > 50 || !ids.every((id) => Number.isInteger(id) && id > 0)) erros.boletoIds = "Boletos inválidos.";
    return { erros, tipo, boletoIds: ids, centavos: 0, parcelas: 0, carencia: 0 };
  }

  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (centavos === null || centavos <= 0) erros.amount = "Informe um valor válido, com até 2 casas decimais.";
  const parcelas = Number(corpo?.installments);
  if (!Number.isInteger(parcelas) || parcelas <= 0) erros.installments = "Informe o número de parcelas.";
  // Carência (meses sem pagar): capital de giro e Pronampe. As regras conferem o máximo de cada um.
  const carencia = Number(corpo?.gracePeriod ?? 0);
  if (!Number.isInteger(carencia) || carencia < 0) erros.gracePeriod = "Carência inválida.";
  return { erros, tipo, centavos, parcelas, carencia, boletoIds: [] };
}

async function ofertaDoTipo(usuario, tipo) {
  const perfil = await perfilDoCliente(usuario.clienteId);
  const ofertas = regras.calcularOfertas(perfil);
  const porTipo = {
    [TIPOS.PESSOAL]: ofertas.pessoal, [TIPOS.CONSIGNADO]: ofertas.consignado, [TIPOS.CAPITAL_GIRO]: ofertas.capitalGiro,
    [TIPOS.PRONAMPE]: ofertas.pronampe, [TIPOS.ANTECIPACAO]: ofertas.antecipacao,
  };
  return { perfil, ofertas, oferta: porTipo[tipo] };
}

// Simulação de qualquer produto: antecipação usa os boletos; os outros, tabela Price.
function simularProduto(tipo, oferta, pedido, perfil) {
  if (tipo === TIPOS.ANTECIPACAO) return regras.simularAntecipacao(oferta, pedido.boletoIds);
  return regras.simular(oferta, pedido.centavos, pedido.parcelas, { tipoPessoa: perfil.tipoPessoa, carencia: pedido.carencia });
}

const nomeDoTipo = (tipo) => NOMES[tipo] || "Empréstimo";

// Tudo o que o banco precisa mostrar antes de contratar (Res. CMN 3.517: CET; Decreto 6.306: IOF).
function simulacaoParaApp(tipo, sim) {
  return {
    type: TIPO_APP[tipo],
    gracePeriod: sim.carencia || 0,
    amount: centavosParaReais(sim.liberado), // o que cai na conta
    iof: centavosParaReais(sim.iof),
    financed: centavosParaReais(sim.financiado), // liberado + IOF
    installments: sim.cronograma.length,
    installmentValue: centavosParaReais(sim.parcela),
    total: centavosParaReais(sim.total),
    interest: centavosParaReais(sim.juros),
    monthlyRate: sim.taxaMensal,
    yearlyRate: sim.taxaAnual,
    cetMonthly: sim.cetMensal,
    cetYearly: sim.cetAnual,
    discount: sim.desconto !== undefined ? centavosParaReais(sim.desconto) : null, // só na antecipação
    firstDueDate: formatar.data(sim.primeiroVencimento),
    lastDueDate: formatar.data(sim.ultimoVencimento),
    schedule: sim.cronograma.map((l) => ({
      number: l.numero,
      dueDate: formatar.data(l.vencimento),
      installment: centavosParaReais(l.parcela),
      interest: centavosParaReais(l.juros),
      amortization: centavosParaReais(l.amortizacao),
      balance: centavosParaReais(l.saldo),
    })),
  };
}

async function simular(corpo, usuario) {
  const pedido = lerPedido(corpo);
  if (Object.keys(pedido.erros).length) throw erroDeValidacao(pedido.erros);
  const { perfil, oferta } = await ofertaDoTipo(usuario, pedido.tipo);
  const sim = simularProduto(pedido.tipo, oferta, pedido, perfil);
  if (sim.erro) throw new ErroApi(400, sim.erro);
  return { simulation: simulacaoParaApp(pedido.tipo, sim) };
}

const emAndamento = new Set(); // uma operação de crédito por cliente de cada vez

async function comTrava(usuario, trabalho) {
  if (emAndamento.has(usuario.clienteId)) throw new ErroApi(409, "Já existe uma operação de crédito sua em andamento.");
  emAndamento.add(usuario.clienteId);
  try {
    return await trabalho();
  } finally {
    emAndamento.delete(usuario.clienteId);
  }
}

const reaisTexto = (centavos) => centavosParaTexto(centavos);

// A CCB (Cédula de Crédito Bancário): todas as condições + cronograma + aceite.
// Vai cifrada para o banco; a impressão digital prova depois que nada foi alterado.
function montarContrato({ numero, tipo, sim, perfil, conta, empregador, usuario, aceiteIso }) {
  return {
    versao: 1,
    numero,
    tipo,
    produto: nomeDoTipo(tipo),
    credor: { nome: "Parabon Bank", banco: "999" },
    emitente: {
      clienteId: usuario.clienteId,
      nome: perfil.linhaCliente.nome_completo,
      tipoPessoa: perfil.tipoPessoa,
    },
    contaCredito: { agencia: conta.codigo_agencia, numero: `${conta.numero_conta}-${conta.digito}` },
    empregador: empregador ? { clienteId: empregador.id, nome: empregador.nome } : null,
    valores: {
      liberado: reaisTexto(sim.liberado),
      iof: reaisTexto(sim.iof),
      financiado: reaisTexto(sim.financiado),
      parcela: reaisTexto(sim.parcela),
      total: reaisTexto(sim.total),
      juros: reaisTexto(sim.juros),
    },
    taxas: { mensal: sim.taxaMensal, anual: sim.taxaAnual, cetMensal: sim.cetMensal, cetAnual: sim.cetAnual },
    carenciaMeses: sim.carencia || 0,
    datas: { contrato: sim.dataContrato, primeiroVencimento: sim.primeiroVencimento, ultimoVencimento: sim.ultimoVencimento },
    cronograma: sim.cronograma.map((l) => ({
      n: l.numero, vencimento: l.vencimento, parcela: reaisTexto(l.parcela), juros: reaisTexto(l.juros),
      amortizacao: reaisTexto(l.amortizacao), saldo: reaisTexto(l.saldo),
    })),
    // Antecipação: quais boletos foram antecipados (código, valor e vencimento de cada um).
    boletosAntecipados: tipo === TIPOS.ANTECIPACAO
      ? sim.cronograma.map((l) => ({ id: l.recebivelId, vencimento: l.vencimento, valor: reaisTexto(l.parcela), desconto: reaisTexto(l.juros) }))
      : undefined,
    clausulas: [
      tipo === TIPOS.ANTECIPACAO
        ? "Antecipação de recebíveis: desconto simples proporcional aos dias até o vencimento de cada boleto."
        : "Sistema de amortização: Tabela Price (parcelas iguais).",
      tipo === TIPOS.ANTECIPACAO
        ? "IOF calculado conforme o Decreto 6.306/2007 (alíquota de pessoa jurídica) e descontado do valor liberado."
        : "IOF calculado conforme o Decreto 6.306/2007 e financiado junto com o valor liberado.",
      "Atraso: multa de 2% e juros de mora de 1% ao mês, pro rata dia (CDC, art. 52 §1º).",
      "Quitação ou amortização antecipada com redução proporcional dos juros (CDC, art. 52 §2º).",
      "Direito de arrependimento em até 7 dias, devolvendo o valor recebido (CDC, art. 49).",
      {
        CONSIGNADO_CLT: "Consignado CLT: as parcelas são descontadas automaticamente da conta no vencimento, até 30% do salário.",
        CAPITAL_GIRO: "Capital de giro: as parcelas são debitadas automaticamente da conta da empresa no vencimento, até 30% do faturamento médio; a empresa pode antecipar parcelas pelo aplicativo.",
        PESSOAL: "As parcelas são pagas pelo emitente no aplicativo, até o vencimento.",
        PRONAMPE: "Pronampe: juros de Selic + 6% ao ano (taxa fixada na contratação); parcelas debitadas automaticamente da conta da empresa no vencimento, até 30% do faturamento médio.",
        ANTECIPACAO: "Antecipação: cada parcela corresponde a um boleto antecipado e é debitada da conta da empresa no vencimento desse boleto, tenha ou não o cliente pago. O boleto continua sendo pago à empresa.",
      }[tipo],
      ...(sim.carencia
        ? [`Carência de ${sim.carencia} ${sim.carencia === 1 ? "mês" : "meses"}: os juros desse período são incorporados ao saldo e a 1ª parcela vence em ${sim.primeiroVencimento.split("-").reverse().join("/")}.`]
        : []),
    ],
    aceite: { em: aceiteIso, ip: usuario.ip || null, meio: "Aplicativo Parabon Bank, com senha" },
  };
}

async function contratar(corpo, usuario) {
  const pedido = lerPedido(corpo);
  const { erros, tipo } = pedido;
  const senha = typeof corpo?.password === "string" ? corpo.password : "";
  if (!senha) erros.password = "Informe sua senha.";
  if (corpo?.acceptTerms !== true) erros.acceptTerms = "Leia e aceite as condições do contrato (CCB).";
  if (Object.keys(erros).length) throw erroDeValidacao(erros);

  return comTrava(usuario, async () => {
    try {
      // Limite e condições recalculados agora, do banco: o que veio do app é só o pedido.
      const { perfil, ofertas, oferta } = await ofertaDoTipo(usuario, tipo);
      const sim = simularProduto(tipo, oferta, pedido, perfil);
      if (sim.erro) throw new ErroApi(400, sim.erro);
      const parcelas = sim.cronograma.length;

      await internos.confirmarSenha(usuario.usuarioId, senha);

      const conta = await contas.contaPrincipal(usuario.clienteId);
      let empregador = null;
      if (tipo === TIPOS.CONSIGNADO) {
        const linha = await clientes.buscarLinha(oferta.empregadorId);
        empregador = { id: oferta.empregadorId, nome: linha.nome_completo };
      }
      const bytes = await internos.bytesAleatorios();
      const numero = `CCB-${sim.dataContrato.replace(/-/g, "")}-${bytes.toString("hex").slice(0, 10).toUpperCase()}`;
      const [{ agora }] = await consultar("SELECT DATE_FORMAT(NOW(), '%Y-%m-%dT%H:%i:%s') AS agora");
      const contrato = montarContrato({ numero, tipo, sim, perfil, conta, empregador, usuario, aceiteIso: agora });
      const automatico = DEBITO_AUTOMATICO.includes(tipo);
      const [{ cifrado, impressaoDigital }, [descricao], boletosDoCarne] = await Promise.all([
        internos.protegerDocumento(CAMPO_CONTRATO, JSON.stringify(contrato)),
        movimentacao.cifrarDescricoes([`${nomeDoTipo(tipo)} ${numero} (${parcelas}x)`]),
        // O carnê: um boleto do banco para cada parcela (no débito automático ele fica "programado").
        boletosParcelas.prepararBoletos(sim.cronograma.map((l) => ({
          centavos: l.parcela,
          vencimento: l.vencimento,
          texto: boletosParcelas.textoDaParcela({
            numero: l.numero, total: parcelas, produto: nomeDoTipo(tipo), contrato: numero, automatico,
          }),
        }))),
      ]);

      const emprestimoId = await transacao(async (sql) => {
        const travadas = await movimentacao.travarContas(sql, [conta.id]);
        const novo = await sql(
          `INSERT INTO emprestimo (cliente_id, conta_id, empregador_cliente_id, tipo, valor_solicitado, valor_aprovado,
                                   valor_liberado, iof, valor_financiado, taxa_juros, cet_mensal, cet_anual,
                                   quantidade_parcelas, valor_parcela, valor_total, contrato_cifrado, contrato_impressao,
                                   aceite_em, data_aprovacao, data_contratacao, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONTRATADO')`,
          [usuario.clienteId, conta.id, empregador?.id ?? null, tipo, reaisTexto(sim.liberado), reaisTexto(sim.liberado),
            reaisTexto(sim.liberado), reaisTexto(sim.iof), reaisTexto(sim.financiado), sim.taxaMensal.toFixed(4),
            sim.cetMensal.toFixed(4), sim.cetAnual.toFixed(4), parcelas, reaisTexto(sim.parcela), reaisTexto(sim.total),
            cifrado, impressaoDigital, agora, agora, agora],
        );
        // Antecipação: trava os boletos e liga ao contrato. Se algum foi pago, cancelado ou antecipado
        // por outro pedido no meio do caminho, nada é contratado.
        if (tipo === TIPOS.ANTECIPACAO) {
          const ids = sim.cronograma.map((l) => l.recebivelId);
          const livres = await sql(
            `SELECT id FROM cobranca WHERE id IN (?) AND emissor_cliente_id = ? AND status = 'PENDENTE'
                AND antecipacao_emprestimo_id IS NULL FOR UPDATE`,
            [ids, usuario.clienteId],
          );
          if (livres.length !== ids.length) throw new ErroApi(409, "Algum boleto mudou de situação. Simule de novo.");
          await sql("UPDATE cobranca SET antecipacao_emprestimo_id = ? WHERE id IN (?)", [novo.insertId, ids]);
        }
        // Parcelas exatamente como no cronograma aceito (datas e valores), cada uma com seu boleto.
        const parcelasCriadas = [];
        for (const l of sim.cronograma) {
          const criada = await sql(
            `INSERT INTO parcela_emprestimo (emprestimo_id, numero_parcela, valor, vencimento, status)
             VALUES (?, ?, ?, ?, 'ABERTA')`,
            [novo.insertId, l.numero, reaisTexto(l.parcela), l.vencimento],
          );
          parcelasCriadas.push({ id: criada.insertId, centavos: l.parcela, vencimento: l.vencimento });
        }
        await boletosParcelas.inserirBoletos(sql, {
          pagadorClienteId: usuario.clienteId, parcelas: parcelasCriadas, preparados: boletosDoCarne,
        });
        // Só o valor liberado cai na conta: o IOF é recolhido pelo banco.
        await movimentacao.lancar(sql, travadas[Number(conta.id)], {
          sentido: +1, centavos: sim.liberado, tipo: "EMPRESTIMO_CREDITO", descricaoCifrada: descricao, identificador: numero,
        });
        await sql(
          `INSERT INTO analise_credito (cliente_id, score, classificacao_risco, limite_sugerido, status, motivo, versao_algoritmo)
           VALUES (?, ?, ?, ?, 'APROVADA', ?, ?)`,
          [usuario.clienteId, ofertas.score, ofertas.faixa, reaisTexto(oferta.limite), `Contratado ${numero}`, ofertas.versao],
        );
        await auditoria.registrar(
          { acao: "EMPRESTIMO_CONTRATACAO", entidade: "emprestimo", entidadeId: novo.insertId, resultado: "SUCESSO", usuario },
          sql,
        );
        return novo.insertId;
      });

      return {
        message: `Empréstimo contratado (${numero}). ${formatarReais(sim.liberado)} já estão na sua conta.`,
        loan: { id: Number(emprestimoId), contract: numero, ...simulacaoParaApp(tipo, sim) },
      };
    } catch (erro) {
      await auditoria.registrarSemFalhar({ acao: "EMPRESTIMO_CONTRATACAO", entidade: "emprestimo", resultado: "FALHA", usuario });
      throw erro;
    }
  });
}

const formatarReais = (centavos) =>
  centavosParaReais(centavos).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// ------------------------------------------------------------ meus empréstimos

async function listar(usuario) {
  const emprestimos = await consultar(
    `SELECT id, tipo, valor_aprovado, valor_liberado, iof, valor_financiado, taxa_juros, cet_mensal, cet_anual,
            quantidade_parcelas, valor_parcela, valor_total, data_contratacao, status, encerrado_em,
            DATEDIFF(CURDATE(), DATE(data_contratacao)) AS dias_contrato
       FROM emprestimo WHERE cliente_id = ? AND status IN ('CONTRATADO','PAGO','CANCELADO')
      ORDER BY data_contratacao DESC, id DESC`,
    [usuario.clienteId],
  );
  if (!emprestimos.length) return { loans: [] };
  const parcelas = await parcelasComBoleto(emprestimos.map((e) => e.id));
  return {
    loans: emprestimos.map((e) => {
      const minhas = parcelas.filter((p) => Number(p.emprestimo_id) === Number(e.id));
      const abertas = minhas.filter((p) => p.status === "ABERTA" || p.status === "ATRASADA");
      const pagas = minhas.filter((p) => p.status === "PAGA");
      const ativo = e.status === "CONTRATADO";
      return {
        id: Number(e.id),
        type: TIPO_APP[e.tipo] || "PERSONAL",
        automaticDebit: DEBITO_AUTOMATICO.includes(e.tipo),
        amount: formatar.reais(e.valor_liberado ?? e.valor_aprovado),
        iof: formatar.reais(e.iof ?? "0"),
        financed: formatar.reais(e.valor_financiado ?? e.valor_aprovado),
        monthlyRate: Number(e.taxa_juros),
        cetMonthly: e.cet_mensal === null ? null : Number(e.cet_mensal),
        cetYearly: e.cet_anual === null ? null : Number(e.cet_anual),
        installmentValue: formatar.reais(e.valor_parcela),
        total: formatar.reais(e.valor_total),
        status: e.status,
        contractedAt: formatar.dataHora(e.data_contratacao),
        closedAt: formatar.dataHora(e.encerrado_em),
        paidInstallments: pagas.length,
        totalInstallments: minhas.length,
        remaining: centavosParaReais(abertas.reduce((s, p) => s + textoParaCentavos(p.valor), 0)),
        // Arrependimento: até 7 dias depois de contratar e sem parcela paga (CDC art. 49).
        canWithdraw: ativo && Number(e.dias_contrato) <= 7 && pagas.length === 0,
        canPayOff: ativo && abertas.length > 0,
        installments: minhas.map((p) => ({
          id: Number(p.id),
          number: Number(p.numero_parcela),
          amount: formatar.reais(p.valor),
          dueDate: formatar.data(p.vencimento),
          paidAt: formatar.data(p.pagamento),
          lateFee: centavosParaReais(textoParaCentavos(p.multa || "0") + textoParaCentavos(p.juros || "0")),
          discount: formatar.reais(p.desconto || "0"),
          status: p.status === "PAGA" ? "PAGA" : p.status === "CANCELADA" ? "CANCELADA" : Number(p.vencida) ? "ATRASADA" : "ABERTA",
          // Boleto da parcela (carnê): linha digitável para pagar ou baixar o PDF.
          boleto: p.linha_digitavel
            ? { digitableLine: boleto.formatarLinha(p.linha_digitavel), status: p.boleto_status }
            : null,
        })),
      };
    }),
  };
}

// Parcelas com o boleto de cada uma. Antes da migração 009 (sem carnê), vem só a parcela.
async function parcelasComBoleto(emprestimoIds) {
  const base = `SELECT p.id, p.emprestimo_id, p.numero_parcela, p.valor, p.vencimento, p.pagamento, p.juros, p.multa,
                       p.desconto, p.status, (p.status IN ('ABERTA','ATRASADA') AND p.vencimento < CURDATE()) AS vencida`;
  try {
    return await consultar(
      `${base}, c.linha_digitavel, c.status AS boleto_status
         FROM parcela_emprestimo p LEFT JOIN cobranca c ON c.parcela_emprestimo_id = p.id
        WHERE p.emprestimo_id IN (?) ORDER BY p.numero_parcela`,
      [emprestimoIds],
    );
  } catch (erro) {
    if (erro.code !== "ER_BAD_FIELD_ERROR") throw erro;
    return consultar(`${base} FROM parcela_emprestimo p WHERE p.emprestimo_id IN (?) ORDER BY p.numero_parcela`, [emprestimoIds]);
  }
}

// Empréstimo do cliente logado (404 se não for dele).
async function emprestimoDoCliente(idTexto, usuario) {
  if (!/^\d{1,18}$/.test(String(idTexto)) || Number(idTexto) <= 0) throw new ErroApi(404, "Empréstimo não encontrado.");
  const [e] = await consultar(
    `SELECT id, tipo, conta_id, status, taxa_juros, valor_liberado, valor_aprovado, contrato_cifrado, contrato_impressao,
            DATEDIFF(CURDATE(), DATE(data_contratacao)) AS dias_contrato
       FROM emprestimo WHERE id = ? AND cliente_id = ?`,
    [Number(idTexto), usuario.clienteId],
  );
  if (!e) throw new ErroApi(404, "Empréstimo não encontrado.");
  return e;
}

async function parcelasAbertas(emprestimoId, sql = consultar) {
  const linhas = await sql(
    `SELECT id, numero_parcela, valor, DATE_FORMAT(vencimento, '%Y-%m-%d') AS vencimento
       FROM parcela_emprestimo WHERE emprestimo_id = ? AND status IN ('ABERTA','ATRASADA') ORDER BY numero_parcela`,
    [emprestimoId],
  );
  return linhas.map((p) => ({ id: Number(p.id), numero: Number(p.numero_parcela), valor: textoParaCentavos(p.valor), vencimento: p.vencimento }));
}

// ------------------------------------------------------------ quitação antecipada (CDC art. 52 §2º)

async function simularQuitacao(idTexto, usuario) {
  const e = await emprestimoDoCliente(idTexto, usuario);
  if (e.status !== "CONTRATADO") throw new ErroApi(400, "Esse empréstimo não está em aberto.");
  const abertas = await parcelasAbertas(e.id);
  const q = financeiro.saldoParaQuitar({ parcelas: abertas, taxaMensal: Number(e.taxa_juros), hojeIso: regras.hoje() });
  return {
    payoff: {
      loanId: Number(e.id),
      openInstallments: abertas.length,
      withoutDiscount: centavosParaReais(q.semDesconto),
      discount: centavosParaReais(q.desconto),
      total: centavosParaReais(q.total),
    },
  };
}

async function quitar(idTexto, corpo, usuario) {
  const senha = typeof corpo?.password === "string" ? corpo.password : "";
  if (!senha) throw erroDeValidacao({ password: "Informe sua senha." });
  const e = await emprestimoDoCliente(idTexto, usuario);
  if (e.status !== "CONTRATADO") throw new ErroApi(400, "Esse empréstimo não está em aberto.");

  return comTrava(usuario, async () => {
    await internos.confirmarSenha(usuario.usuarioId, senha);
    const [descricao] = await movimentacao.cifrarDescricoes([`Quitação antecipada do ${nomeDoTipo(e.tipo).toLowerCase()}`]);
    try {
      const resultado = await transacao(async (sql) => {
        const [atual] = await sql("SELECT status FROM emprestimo WHERE id = ? FOR UPDATE", [e.id]);
        if (atual.status !== "CONTRATADO") throw new ErroApi(400, "Esse empréstimo não está em aberto.");
        const abertas = await parcelasAbertas(e.id, sql);
        const q = financeiro.saldoParaQuitar({ parcelas: abertas, taxaMensal: Number(e.taxa_juros), hojeIso: regras.hoje() });
        const travadas = await movimentacao.travarContas(sql, [e.conta_id]);
        await movimentacao.lancar(sql, travadas[Number(e.conta_id)], {
          sentido: -1, centavos: q.total, tipo: "EMPRESTIMO_QUITACAO", descricaoCifrada: descricao, identificador: `QUIT-${e.id}`,
        });
        for (const item of q.itens) {
          await sql(
            `UPDATE parcela_emprestimo SET status = 'PAGA', pagamento = CURDATE(), desconto = ?, multa = ?, juros = ?
              WHERE id = ?`,
            [reaisTexto(item.desconto), reaisTexto(item.multa), reaisTexto(item.juros), item.id],
          );
          // O boleto dessa parcela não precisa mais ser pago: a quitação substituiu.
          await boletosParcelas.baixarBoleto(sql, item.id, { status: "CANCELADA" });
        }
        await sql("UPDATE emprestimo SET status = 'PAGO', encerrado_em = NOW() WHERE id = ?", [e.id]);
        await auditoria.registrar(
          { acao: "EMPRESTIMO_QUITACAO", entidade: "emprestimo", entidadeId: e.id, resultado: "SUCESSO", usuario },
          sql,
        );
        return q;
      });
      return {
        message: `Empréstimo quitado com ${formatarReais(resultado.desconto)} de desconto nos juros.`,
        paid: centavosParaReais(resultado.total),
        discount: centavosParaReais(resultado.desconto),
      };
    } catch (erro) {
      if (erro.message === "Saldo insuficiente.") throw new ErroApi(400, "Saldo insuficiente para quitar o empréstimo.");
      throw erro;
    }
  });
}

// ------------------------------------------------------------ arrependimento (CDC art. 49)

async function desistir(idTexto, corpo, usuario) {
  const senha = typeof corpo?.password === "string" ? corpo.password : "";
  if (!senha) throw erroDeValidacao({ password: "Informe sua senha." });
  const e = await emprestimoDoCliente(idTexto, usuario);
  if (e.status !== "CONTRATADO") throw new ErroApi(400, "Esse empréstimo não está em aberto.");
  if (Number(e.dias_contrato) > 7) throw new ErroApi(400, "O prazo de arrependimento (7 dias) já passou. Você pode quitar antecipadamente.");

  return comTrava(usuario, async () => {
    await internos.confirmarSenha(usuario.usuarioId, senha);
    const devolver = textoParaCentavos(e.valor_liberado ?? e.valor_aprovado);
    const [descricao] = await movimentacao.cifrarDescricoes([`Devolução do ${nomeDoTipo(e.tipo).toLowerCase()} (arrependimento)`]);
    try {
      await transacao(async (sql) => {
        const [atual] = await sql("SELECT status FROM emprestimo WHERE id = ? FOR UPDATE", [e.id]);
        if (atual.status !== "CONTRATADO") throw new ErroApi(400, "Esse empréstimo não está em aberto.");
        const [{ pagas }] = await sql(
          "SELECT COUNT(*) AS pagas FROM parcela_emprestimo WHERE emprestimo_id = ? AND status = 'PAGA'",
          [e.id],
        );
        if (Number(pagas) > 0) throw new ErroApi(400, "Já há parcela paga: use a quitação antecipada.");
        const travadas = await movimentacao.travarContas(sql, [e.conta_id]);
        // Devolve só o que recebeu; juros e IOF não são cobrados. Sem usar o limite da conta.
        if (travadas[Number(e.conta_id)].saldo < devolver) {
          throw new ErroApi(400, `Para desistir, você precisa ter ${formatarReais(devolver)} na conta.`);
        }
        await movimentacao.lancar(sql, travadas[Number(e.conta_id)], {
          sentido: -1, centavos: devolver, tipo: "EMPRESTIMO_DEVOLUCAO", descricaoCifrada: descricao, identificador: `DEV-${e.id}`,
        });
        const canceladas = await sql(
          "SELECT id FROM parcela_emprestimo WHERE emprestimo_id = ? AND status IN ('ABERTA','ATRASADA')",
          [e.id],
        );
        await sql("UPDATE parcela_emprestimo SET status = 'CANCELADA' WHERE emprestimo_id = ? AND status IN ('ABERTA','ATRASADA')", [e.id]);
        for (const p of canceladas) await boletosParcelas.baixarBoleto(sql, p.id, { status: "CANCELADA" }); // carnê cancelado
        await sql("UPDATE emprestimo SET status = 'CANCELADO', encerrado_em = NOW() WHERE id = ?", [e.id]);
        // Antecipação desfeita: os boletos voltam a ficar livres.
        if (e.tipo === TIPOS.ANTECIPACAO) {
          await sql("UPDATE cobranca SET antecipacao_emprestimo_id = NULL WHERE antecipacao_emprestimo_id = ?", [e.id]);
        }
        await auditoria.registrar(
          { acao: "EMPRESTIMO_ARREPENDIMENTO", entidade: "emprestimo", entidadeId: e.id, resultado: "SUCESSO", usuario },
          sql,
        );
      });
      return { message: `Desistência registrada. ${formatarReais(devolver)} foram devolvidos e o contrato foi cancelado.` };
    } catch (erro) {
      await auditoria.registrarSemFalhar({ acao: "EMPRESTIMO_ARREPENDIMENTO", entidade: "emprestimo", entidadeId: e.id, resultado: "FALHA", usuario });
      throw erro;
    }
  });
}

// ------------------------------------------------------------ liquidar parcela (app, boleto ou débito)

// Valor a pagar hoje: a parcela + multa de 2% e mora de 1% ao mês se passou do vencimento.
function valorDaParcelaHoje(parcela) {
  const valor = textoParaCentavos(parcela.valor);
  const { multa, juros } = regras.encargosDeAtraso(valor, Number(parcela.dias_atraso || 0));
  return { valor, multa, juros, total: valor + multa + juros };
}

// O único lugar que dá baixa numa parcela: debita a conta (já travada), marca a parcela PAGA,
// dá baixa no boleto dela (carnê) e encerra o empréstimo se era a última.
// Chamado pelo app (pagar parcela), pelo pagamento do boleto e pelo débito automático.
async function liquidarParcela(sql, { parcela, conta, cobranca, descricaoCifrada, usuario, acao }) {
  const [atual] = await sql("SELECT status FROM parcela_emprestimo WHERE id = ? FOR UPDATE", [parcela.id]);
  if (!atual || atual.status === "PAGA" || atual.status === "CANCELADA") {
    throw new ErroApi(400, "Essa parcela já está paga.");
  }
  const transacaoId = await movimentacao.lancar(sql, conta, {
    sentido: -1, centavos: cobranca.total, tipo: "EMPRESTIMO_PARCELA", descricaoCifrada, identificador: `PARC-${parcela.id}`,
  });
  await sql(
    "UPDATE parcela_emprestimo SET status = 'PAGA', pagamento = CURDATE(), multa = ?, juros = ? WHERE id = ?",
    [reaisTexto(cobranca.multa), reaisTexto(cobranca.juros), parcela.id],
  );
  await boletosParcelas.baixarBoleto(sql, parcela.id, { status: "PAGA", transacaoId, contaPagadoraId: conta.id });
  await quitarSeTerminou(sql, parcela.emprestimo_id);
  await auditoria.registrar(
    { acao, entidade: "parcela_emprestimo", entidadeId: parcela.id, resultado: "SUCESSO", usuario },
    sql,
  );
  return transacaoId;
}

// Pagar uma parcela pelo app (qualquer produto, inclusive os de débito automático: é o mesmo que
// pagar o boleto dela antes do débito). Paga-se da conta do próprio cliente, com senha.
async function pagarParcela(idTexto, corpo, usuario) {
  if (!/^\d{1,18}$/.test(String(idTexto))) throw new ErroApi(404, "Parcela não encontrada.");
  const senha = typeof corpo?.password === "string" ? corpo.password : "";
  if (!senha) throw erroDeValidacao({ password: "Informe sua senha." });

  const [parcela] = await consultar(
    `SELECT p.id, p.emprestimo_id, p.numero_parcela, p.valor, p.status, e.tipo, e.conta_id,
            GREATEST(DATEDIFF(CURDATE(), p.vencimento), 0) AS dias_atraso
       FROM parcela_emprestimo p JOIN emprestimo e ON e.id = p.emprestimo_id
      WHERE p.id = ? AND e.cliente_id = ? AND e.status = 'CONTRATADO'`,
    [Number(idTexto), usuario.clienteId],
  );
  if (!parcela) throw new ErroApi(404, "Parcela não encontrada.");
  if (parcela.status === "PAGA" || parcela.status === "CANCELADA") throw new ErroApi(400, "Essa parcela já está paga.");

  return comTrava(usuario, async () => {
    await internos.confirmarSenha(usuario.usuarioId, senha);
    const cobranca = valorDaParcelaHoje(parcela);
    const [descricao] = await movimentacao.cifrarDescricoes([
      `Parcela ${parcela.numero_parcela} do ${nomeDoTipo(parcela.tipo).toLowerCase()}${cobranca.multa ? " (com encargos de atraso)" : ""}`,
    ]);
    try {
      await transacao(async (sql) => {
        const travadas = await movimentacao.travarContas(sql, [parcela.conta_id]);
        await liquidarParcela(sql, {
          parcela, conta: travadas[Number(parcela.conta_id)], cobranca, descricaoCifrada: descricao, usuario,
          acao: "EMPRESTIMO_PARCELA",
        });
      });
    } catch (erro) {
      if (erro.message === "Saldo insuficiente.") throw new ErroApi(400, "Saldo insuficiente para pagar a parcela.");
      throw erro;
    }
    return {
      message: cobranca.multa ? "Parcela paga, com multa e juros de atraso." : "Parcela paga. Obrigado por pagar em dia!",
      paid: centavosParaReais(cobranca.total),
      lateFee: centavosParaReais(cobranca.multa + cobranca.juros),
    };
  });
}

// Quando não sobra parcela aberta, o empréstimo vira PAGO (e deixa de comprometer a renda).
async function quitarSeTerminou(sql, emprestimoId) {
  const [{ abertas }] = await sql(
    "SELECT COUNT(*) AS abertas FROM parcela_emprestimo WHERE emprestimo_id = ? AND status IN ('ABERTA','ATRASADA')",
    [emprestimoId],
  );
  if (Number(abertas) === 0) {
    await sql("UPDATE emprestimo SET status = 'PAGO', encerrado_em = NOW() WHERE id = ? AND status = 'CONTRATADO'", [emprestimoId]);
  }
}

// ------------------------------------------------------------ contrato (CCB)

// Abre o contrato cifrado e confere a impressão digital: se alguém mexeu no banco, não bate.
async function contratoDoEmprestimo(idTexto, usuario) {
  const e = await emprestimoDoCliente(idTexto, usuario);
  if (!e.contrato_cifrado) throw new ErroApi(404, "Esse empréstimo é de antes dos contratos digitais.");
  const texto = await internos.abrirDocumento(CAMPO_CONTRATO, e.contrato_cifrado);
  const { impressaoDigital } = await internos.protegerDocumento(CAMPO_CONTRATO, texto);
  const integro = impressaoDigital === e.contrato_impressao;
  if (!integro) {
    await auditoria.registrarSemFalhar({ acao: "CONTRATO_ALTERADO", entidade: "emprestimo", entidadeId: e.id, resultado: "FALHA", usuario });
  }
  return { contrato: JSON.parse(texto), integro, impressao: e.contrato_impressao, status: e.status };
}

module.exports = {
  TIPOS, NOMES, DEBITO_AUTOMATICO, perfilDoCliente, limite, simular, contratar, listar, pagarParcela, quitarSeTerminou,
  simularQuitacao, quitar, desistir, contratoDoEmprestimo, liquidarParcela, valorDaParcelaHoje,
};
