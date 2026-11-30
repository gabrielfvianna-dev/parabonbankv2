// Seguros: vitrine, simular, contratar, ver a apólice, cancelar, mensalidade e sinistro ("acionar").
//
// Quem decide preço, cobertura, carência e franquia é seguros/regras.js (funções puras).
// Aqui fica o que depende do banco de dados, do dinheiro e da criptografia:
//
//   - O app manda só as ESCOLHAS (valor da cobertura, plano, aparelho...). O preço é sempre
//     recalculado no servidor na hora de contratar: não adianta mandar um preço mais baixo.
//   - Contratar pede a senha e o aceite. A 1ª mensalidade sai da conta na hora, na mesma transação
//     do banco que grava a apólice (ou tudo grava, ou nada grava).
//   - A apólice inteira fica CIFRADA, com impressão digital (HMAC): se alguém mexer no banco de dados,
//     o documento sai com aviso. Beneficiários, IMEI e endereço também ficam cifrados.
//   - IMEI vira índice cego (HMAC): ninguém faz dois seguros do mesmo aparelho, e o IMEI não fica aberto.
//   - Mensalidades: uma por mês (competência). O índice único no banco impede cobrar o mesmo mês 2 vezes.
//   - Cancelar em até 7 dias devolve tudo (arrependimento). Depois, cancela sem multa e sem devolução.
//   - Apólice de outra pessoa responde igual a inexistente (404). Tudo que muda fica na auditoria.

"use strict";

const { consultar, transacao } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { centavosParaTexto, textoParaCentavos, centavosParaReais } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const { somarMeses } = require("../credito/financeiro");
const { hoje } = require("../credito/regras");
const regras = require("../seguros/regras");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const clientes = require("./clientes");
const movimentacao = require("./movimentacao");

const CAMPO_APOLICE = "seguro_apolice";
const CAMPO_DETALHES = "seguro_detalhes";
const CAMPO_SINISTRO = "seguro_sinistro_descricao";
const CAMPO_IMEI = "seguro_imei";

// Nomes que o app usa <-> nomes do banco de dados.
const PRODUTO_DO_APP = { LIFE: "VIDA", PHONE: "CELULAR", CARD_PIX: "CARTAO_PIX", BUSINESS: "EMPRESA" };
const PRODUTO_APP = { VIDA: "LIFE", CELULAR: "PHONE", CARTAO_PIX: "CARD_PIX", EMPRESA: "BUSINESS" };
const PLANO_DO_APP = { BASIC: "BASICO", COMPLETE: "COMPLETO" };
const PLANO_APP = { BASICO: "BASIC", COMPLETO: "COMPLETE", UNICO: "SINGLE", PERSONALIZADO: "CUSTOM" };
const STATUS_APP = { ATIVA: "ACTIVE", SUSPENSA: "SUSPENDED", CANCELADA: "CANCELED" };
const SINISTRO_APP = { EM_ANALISE: "IN_REVIEW", APROVADO: "APPROVED", NEGADO: "DENIED", PAGO: "PAID" };

// Quantas apólices valendo (ativa ou suspensa) de cada produto um cliente pode ter.
const MAXIMO_POR_PRODUTO = { VIDA: 1, CELULAR: regras.CELULAR.maximoAparelhos, CARTAO_PIX: 1, EMPRESA: 1 };

// Frase curta da vitrine.
const CHAMADAS = {
  VIDA: "Deixe quem você ama protegido. A partir de 18 anos.",
  CELULAR: "Roubo, furto e, no Completo, quebra da tela.",
  CARTAO_PIX: "Pix ou compra sob ameaça e celular roubado.",
  EMPRESA: "Incêndio, roubo, danos elétricos e danos a terceiros.",
};

const reaisApp = (centavos) => (centavos === null || centavos === undefined ? null : centavosParaReais(centavos));
const reaisTexto = (centavos) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

// Número no formato APL-AAAAMMDD-XXXXXX (ou SIN-...), com a parte final sorteada pela criptografia.
async function novoNumero(prefixo) {
  const bytes = await internos.bytesAleatorios();
  return `${prefixo}-${hoje().replace(/-/g, "")}-${bytes.subarray(0, 3).toString("hex").toUpperCase()}`;
}

// O que as regras precisam saber do cliente (vem do cadastro, nunca do app).
async function retratoDoCliente(clienteId) {
  const linha = await clientes.buscarLinha(clienteId);
  return {
    linha,
    cliente: {
      tipoPessoa: linha.tipo_pessoa || "PF",
      nascimento: linha.data_nascimento ? String(linha.data_nascimento).slice(0, 10) : null,
      hoje: hoje(),
    },
  };
}

// Converte o pedido do app para o formato das regras (só troca nomes; quem valida são as regras).
function pedidoDoApp(corpo) {
  const produto = PRODUTO_DO_APP[corpo?.product];
  return { produto, pedido: { ...corpo, plan: PLANO_DO_APP[corpo?.plan] || corpo?.plan } };
}

function cotacaoParaApp(c) {
  return {
    product: PRODUTO_APP[c.produto],
    plan: PLANO_APP[c.plano],
    coverage: reaisApp(c.capital),
    monthlyNet: reaisApp(c.premioLiquido),
    iof: reaisApp(c.iof),
    iofRate: Number((c.aliquotaIof * 100).toFixed(2)),
    monthlyTotal: reaisApp(c.premioTotal),
    deductible: c.franquiaTexto,
    waitingPeriods: c.carencias,
    rateSummary: c.resumoTaxa,
    coverages: c.coberturas.map((x) => ({ code: x.codigo || null, name: x.nome, amount: reaisApp(x.valor) })),
  };
}

// ------------------------------------------------------------ vitrine e lista

async function listar(usuario) {
  const { cliente } = await retratoDoCliente(usuario.clienteId);
  const linhas = await consultar(
    `SELECT id, numero, produto, plano, capital, premio_total, status, inicio_vigencia, proximo_vencimento,
            detalhes_cifrados, DATEDIFF(NOW(), aceite_em) AS dias
       FROM seguro_apolice WHERE cliente_id = ? AND status <> 'CANCELADA' ORDER BY id DESC LIMIT 50`,
    [usuario.clienteId],
  );
  // Abre só o que a lista mostra (modelo do celular). Os detalhes completos ficam no detalhe.
  const detalhes = await Promise.all(
    linhas.map((l) => (l.produto === "CELULAR" ? internos.abrirDocumento(CAMPO_DETALHES, l.detalhes_cifrados).then(JSON.parse) : null)),
  );

  const valendo = (produto) => linhas.filter((l) => l.produto === produto).length;
  const ofertas = Object.entries(regras.PRODUTOS)
    .filter(([, p]) => p.pessoas.includes(cliente.tipoPessoa))
    .map(([produto, p]) => {
      const preco = regras.aPartirDe(produto, cliente);
      const cheio = valendo(produto) >= MAXIMO_POR_PRODUTO[produto];
      return {
        product: PRODUTO_APP[produto],
        name: p.nome,
        pitch: CHAMADAS[produto],
        fromPrice: preco.disponivel ? reaisApp(preco.premioTotal) : null,
        available: preco.disponivel && !cheio,
        reason: !preco.disponivel ? preco.motivo : cheio ? "Você já tem o máximo deste seguro." : null,
      };
    });

  return {
    personType: cliente.tipoPessoa,
    offers: ofertas,
    policies: linhas.map((l, i) => ({
      id: l.id,
      number: l.numero,
      product: PRODUTO_APP[l.produto],
      name: regras.PRODUTOS[l.produto].nome,
      plan: PLANO_APP[l.plano],
      coverage: formatar.reais(l.capital),
      monthlyTotal: formatar.reais(l.premio_total),
      status: STATUS_APP[l.status],
      label: detalhes[i]?.modelo || `Cobertura ${reaisTexto(textoParaCentavos(l.capital))}`,
      nextDue: formatar.data(l.proximo_vencimento),
    })),
  };
}

// ------------------------------------------------------------ simular e contratar

async function simular(corpo, usuario) {
  const { cliente } = await retratoDoCliente(usuario.clienteId);
  const { produto, pedido } = pedidoDoApp(corpo);
  const cotacao = regras.cotar(produto, pedido, cliente);
  if (cotacao.erros) throw erroDeValidacao(cotacao.erros);
  return { quote: cotacaoParaApp(cotacao) };
}

const CONDICOES = [
  "A mensalidade é debitada da conta todo mês, no mesmo dia da contratação.",
  "Sem pagamento, a cobertura fica suspensa até o pagamento; com 60 dias sem pagar, a apólice é cancelada.",
  "Você pode cancelar quando quiser, sem multa. Em até 7 dias da contratação, devolvemos tudo o que foi pago.",
  "Para acionar o seguro, use \"Acionar seguro\" no app. A indenização cai na conta, já descontada a franquia.",
  "Declarações falsas na contratação ou no aviso de sinistro fazem perder o direito à indenização (Código Civil, art. 766).",
];

// Monta a apólice (o que a pessoa aceitou), para cifrar e guardar.
function montarApolice({ numero, cotacao, linha, documento, conta, usuario, aceiteIso }) {
  return {
    numero,
    produto: cotacao.produto,
    nomeProduto: regras.PRODUTOS[cotacao.produto].nome,
    plano: cotacao.plano,
    segurado: { nome: linha.nome_completo, documento },
    conta: `${conta.numero_conta}-${conta.digito}`,
    capital: cotacao.capital,
    coberturas: cotacao.coberturas,
    premioLiquido: cotacao.premioLiquido,
    aliquotaIof: cotacao.aliquotaIof,
    iof: cotacao.iof,
    premioTotal: cotacao.premioTotal,
    resumoTaxa: cotacao.resumoTaxa,
    franquiaTexto: cotacao.franquiaTexto,
    carencias: cotacao.carencias,
    detalhes: cotacao.detalhes,
    vigencia: { inicio: aceiteIso.slice(0, 10), renovacao: "Mensal e automática" },
    condicoes: CONDICOES,
    aceite: { em: aceiteIso, ip: usuario.ip || null },
    versao: cotacao.versao,
  };
}

async function contratar(corpo, usuario) {
  const { linha, cliente } = await retratoDoCliente(usuario.clienteId);
  const { produto, pedido } = pedidoDoApp(corpo);
  const cotacao = regras.cotar(produto, pedido, cliente);
  if (cotacao.erros) throw erroDeValidacao(cotacao.erros);

  const erros = {};
  if (corpo?.acceptTerms !== true) erros.acceptTerms = "Leia e aceite as condições do seguro.";
  if (typeof corpo?.password !== "string" || !corpo.password) erros.password = "Digite sua senha.";
  if (Object.keys(erros).length) throw erroDeValidacao(erros);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const conta = await contas.contaPrincipal(usuario.clienteId);
  const abertos = await clientes.dadosAbertos(linha);
  const documento = abertos.cnpj
    ? `CNPJ ${abertos.cnpj}`
    : `CPF ***.${String(abertos.cpf).slice(3, 6)}.${String(abertos.cpf).slice(6, 9)}-**`;
  const numero = await novoNumero("APL");
  const agora = new Date();
  const aceiteIso = `${hoje()} ${agora.toTimeString().slice(0, 8)}`;
  const apolice = montarApolice({ numero, cotacao, linha, documento, conta, usuario, aceiteIso });
  const inicio = hoje();

  // Tudo que é chamada de rede (criptografia) acontece ANTES de abrir a transação do banco.
  const [docApolice, docDetalhes, [descricao], bemIndice] = await Promise.all([
    internos.protegerDocumento(CAMPO_APOLICE, JSON.stringify(apolice)),
    internos.protegerDocumento(CAMPO_DETALHES, JSON.stringify(cotacao.detalhes)),
    movimentacao.cifrarDescricoes([`${regras.PRODUTOS[produto].nome} ${numero} (1ª mensalidade)`]),
    cotacao.bem ? internos.indices({ [CAMPO_IMEI]: cotacao.bem }).then((i) => i[CAMPO_IMEI]) : null,
  ]);

  let apoliceId;
  try {
    apoliceId = await transacao(async (sql) => {
      // Travar a conta primeiro faz pedidos do mesmo cliente andarem em fila (sem duplicar seguro).
      const travadas = await movimentacao.travarContas(sql, [conta.id]);
      const contaTravada = travadas[Number(conta.id)];

      const [{ total }] = await sql(
        "SELECT COUNT(*) AS total FROM seguro_apolice WHERE cliente_id = ? AND produto = ? AND status IN ('ATIVA','SUSPENSA')",
        [usuario.clienteId, produto],
      );
      if (Number(total) >= MAXIMO_POR_PRODUTO[produto]) throw new ErroApi(400, "Você já tem o máximo deste seguro.");
      if (bemIndice) {
        const [repetido] = await sql(
          "SELECT id FROM seguro_apolice WHERE bem_indice = ? AND status IN ('ATIVA','SUSPENSA') LIMIT 1 FOR UPDATE",
          [bemIndice],
        );
        if (repetido) throw erroDeValidacao({ imei: "Este aparelho já tem um seguro ativo." });
      }
      if (contaTravada.saldo < cotacao.premioTotal) {
        throw new ErroApi(400, `Saldo insuficiente para a 1ª mensalidade (${reaisTexto(cotacao.premioTotal)}).`);
      }

      const novo = await sql(
        `INSERT INTO seguro_apolice (numero, cliente_id, conta_id, produto, plano, capital, premio_liquido, iof, premio_total,
                                     detalhes_cifrados, bem_indice, apolice_cifrada, apolice_impressao, status,
                                     inicio_vigencia, proximo_vencimento, aceite_em, versao_regras)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ATIVA', ?, ?, ?, ?)`,
        [numero, usuario.clienteId, conta.id, produto, cotacao.plano, centavosParaTexto(cotacao.capital),
          centavosParaTexto(cotacao.premioLiquido), centavosParaTexto(cotacao.iof), centavosParaTexto(cotacao.premioTotal),
          docDetalhes.cifrado, bemIndice, docApolice.cifrado, docApolice.impressaoDigital,
          inicio, somarMeses(inicio, 1), aceiteIso, cotacao.versao],
      );
      // 1ª mensalidade: sai da conta agora (nunca usa o limite da conta, só o saldo).
      const transacaoId = await movimentacao.lancar(sql, contaTravada, {
        sentido: -1, centavos: cotacao.premioTotal, tipo: "SEGURO_PREMIO", descricaoCifrada: descricao,
        identificador: `SEG1-${novo.insertId}`, // 1ª mensalidade (as mensais usam SEGM-)
      });
      await sql(
        "INSERT INTO seguro_pagamento (apolice_id, competencia, valor, transacao_id) VALUES (?, ?, ?, ?)",
        [novo.insertId, inicio, centavosParaTexto(cotacao.premioTotal), transacaoId],
      );
      await auditoria.registrar(
        { acao: "SEGURO_CONTRATAR", entidade: "seguro_apolice", entidadeId: novo.insertId, resultado: "SUCESSO", usuario },
        sql,
      );
      return novo.insertId;
    });
  } catch (erro) {
    if (erro.message === "Saldo insuficiente.") throw new ErroApi(400, "Saldo insuficiente para a 1ª mensalidade.");
    throw erro;
  }

  return {
    message: `${regras.PRODUTOS[produto].nome} contratado. Apólice ${numero}.`,
    policy: await detalhe(apoliceId, usuario),
  };
}

// ------------------------------------------------------------ detalhe

async function apoliceDoCliente(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Seguro não encontrado.");
  const [linha] = await consultar(
    `SELECT a.*, DATEDIFF(NOW(), a.aceite_em) AS dias FROM seguro_apolice a WHERE a.id = ? AND a.cliente_id = ?`,
    [id, usuario.clienteId],
  );
  if (!linha) throw new ErroApi(404, "Seguro não encontrado.");
  return linha;
}

async function detalhe(idTexto, usuario) {
  const a = await apoliceDoCliente(idTexto, usuario);
  const [detalhes, pagamentos, sinistros] = await Promise.all([
    internos.abrirDocumento(CAMPO_DETALHES, a.detalhes_cifrados).then(JSON.parse),
    consultar(
      "SELECT competencia, valor, status FROM seguro_pagamento WHERE apolice_id = ? ORDER BY competencia DESC LIMIT 24",
      [a.id],
    ),
    consultar(
      `SELECT id, numero, evento, data_ocorrencia, descricao_cifrada, valor_estimado, valor_indenizado, status, criado_em
         FROM seguro_sinistro WHERE apolice_id = ? ORDER BY id DESC`,
      [a.id],
    ),
  ]);
  const relatos = await internos.abrirLote(CAMPO_SINISTRO, sinistros.map((s) => s.descricao_cifrada));
  const eventos = regras.EVENTOS[a.produto];

  // Cobertura de cada linha, refeita pelas regras a partir do que foi guardado (sem confiar no app).
  const coberturas = a.produto === "EMPRESA"
    ? detalhes.coberturas.map((c) => ({ code: c, name: regras.EMPRESA.coberturas[c].nome }))
    : null;

  return {
    id: a.id,
    number: a.numero,
    product: PRODUTO_APP[a.produto],
    name: regras.PRODUTOS[a.produto].nome,
    plan: PLANO_APP[a.plano],
    status: STATUS_APP[a.status],
    canceledReason: a.motivo_cancelamento,
    coverage: formatar.reais(a.capital),
    monthlyNet: formatar.reais(a.premio_liquido),
    iof: formatar.reais(a.iof),
    monthlyTotal: formatar.reais(a.premio_total),
    startDate: formatar.data(a.inicio_vigencia),
    nextDue: formatar.data(a.proximo_vencimento),
    suspendedSince: formatar.data(a.suspensa_desde),
    // Dentro dos 7 dias: cancelar devolve tudo.
    refundOnCancel: a.status !== "CANCELADA" && Number(a.dias) <= regras.DIAS_ARREPENDIMENTO,
    businessCoverages: coberturas,
    // Só o que a pessoa precisa ver. IMEI aparece só com os 4 últimos números.
    details: {
      beneficiaries: detalhes.beneficiarios
        ? detalhes.beneficiarios.map((b) => ({ name: b.nome, relationship: b.parentesco, percent: b.percentual }))
        : a.produto === "VIDA" ? [] : null,
      deviceModel: detalhes.modelo || null,
      imeiEnd: detalhes.imei ? detalhes.imei.slice(-4) : null,
      deviceValue: reaisApp(detalhes.valorAparelho ?? null),
      address: detalhes.endereco
        ? `${detalhes.endereco.logradouro}, ${detalhes.endereco.numero} - ${detalhes.endereco.cidade}/${detalhes.endereco.uf}`
        : null,
    },
    // O que dá para acionar neste seguro (respeitando plano e coberturas contratadas).
    claimEvents: Object.entries(eventos)
      .filter(([, e]) => (!e.plano || e.plano === a.plano) && (!e.cobertura || detalhes.coberturas?.includes(e.cobertura)))
      .map(([code, e]) => ({ code, name: e.nome, waitingDays: e.carencia })),
    payments: pagamentos.map((p) => ({ month: formatar.data(p.competencia), amount: formatar.reais(p.valor), status: p.status })),
    claims: sinistros.map((s, i) => ({
      id: s.id,
      number: s.numero,
      event: eventos[s.evento]?.nome || s.evento,
      date: formatar.data(s.data_ocorrencia),
      description: relatos[i],
      estimatedAmount: formatar.reais(s.valor_estimado),
      paidAmount: formatar.reais(s.valor_indenizado),
      status: SINISTRO_APP[s.status],
      createdAt: formatar.dataHora(s.criado_em),
    })),
  };
}

// A apólice como foi aceita, aberta e conferida pela impressão digital (para o PDF).
async function apoliceAceita(idTexto, usuario) {
  const a = await apoliceDoCliente(idTexto, usuario);
  const texto = await internos.abrirDocumento(CAMPO_APOLICE, a.apolice_cifrada);
  const { impressaoDigital } = await internos.protegerDocumento(CAMPO_APOLICE, texto);
  const integro = impressaoDigital === a.apolice_impressao;
  if (!integro) {
    await auditoria.registrarSemFalhar({ acao: "APOLICE_ALTERADA", entidade: "seguro_apolice", entidadeId: a.id, resultado: "FALHA", usuario });
  }
  return { apolice: JSON.parse(texto), integro, impressao: a.apolice_impressao, status: a.status };
}

// ------------------------------------------------------------ cancelar

async function cancelar(idTexto, corpo, usuario) {
  const a = await apoliceDoCliente(idTexto, usuario);
  if (a.status === "CANCELADA") throw new ErroApi(400, "Este seguro já foi cancelado.");
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha." });
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const arrependimento = Number(a.dias) <= regras.DIAS_ARREPENDIMENTO;
  const [descricao] = await movimentacao.cifrarDescricoes([`Devolução do ${regras.PRODUTOS[a.produto].nome.toLowerCase()} ${a.numero}`]);

  const devolvido = await transacao(async (sql) => {
    const [atual] = await sql("SELECT status FROM seguro_apolice WHERE id = ? FOR UPDATE", [a.id]);
    if (atual.status === "CANCELADA") throw new ErroApi(400, "Este seguro já foi cancelado.");
    let centavos = 0;
    if (arrependimento) {
      // Arrependimento: devolve todas as mensalidades pagas.
      const pagos = await sql("SELECT id, valor FROM seguro_pagamento WHERE apolice_id = ? AND status = 'PAGO' FOR UPDATE", [a.id]);
      centavos = pagos.reduce((s, p) => s + textoParaCentavos(p.valor), 0);
      if (centavos > 0) {
        const travadas = await movimentacao.travarContas(sql, [a.conta_id]);
        await movimentacao.lancar(sql, travadas[Number(a.conta_id)], {
          sentido: 1, centavos, tipo: "SEGURO_ESTORNO", descricaoCifrada: descricao, identificador: `SEG-EST-${a.id}`,
        });
        await sql("UPDATE seguro_pagamento SET status = 'ESTORNADO' WHERE apolice_id = ? AND status = 'PAGO'", [a.id]);
      }
    }
    await sql(
      "UPDATE seguro_apolice SET status = 'CANCELADA', motivo_cancelamento = ?, cancelada_em = NOW() WHERE id = ?",
      [arrependimento ? "ARREPENDIMENTO" : "CLIENTE", a.id],
    );
    await auditoria.registrar(
      { acao: arrependimento ? "SEGURO_ARREPENDIMENTO" : "SEGURO_CANCELAR", entidade: "seguro_apolice", entidadeId: a.id, resultado: "SUCESSO", usuario },
      sql,
    );
    return centavos;
  });

  return {
    message: devolvido > 0
      ? `Seguro cancelado. Devolvemos ${reaisTexto(devolvido)} para a sua conta.`
      : "Seguro cancelado. A cobertura terminou agora e não haverá novas cobranças.",
  };
}

// ------------------------------------------------------------ sinistro (acionar o seguro)

async function abrirSinistro(idTexto, corpo, usuario) {
  const a = await apoliceDoCliente(idTexto, usuario);
  if (a.status === "SUSPENSA") throw new ErroApi(400, "A cobertura está suspensa por falta de pagamento. Deixe saldo na conta.");
  if (a.status !== "ATIVA") throw new ErroApi(400, "Este seguro não está mais valendo.");

  const detalhes = JSON.parse(await internos.abrirDocumento(CAMPO_DETALHES, a.detalhes_cifrados));
  const apolice = {
    produto: a.produto,
    plano: a.plano,
    capital: textoParaCentavos(a.capital),
    inicio: String(a.inicio_vigencia).slice(0, 10),
    coberturas: detalhes.coberturas || [],
  };
  const pedido = regras.validarSinistro(apolice, corpo, hoje());
  if (pedido.erros) throw erroDeValidacao(pedido.erros);

  const [{ abertos }] = await consultar(
    "SELECT COUNT(*) AS abertos FROM seguro_sinistro WHERE apolice_id = ? AND status IN ('EM_ANALISE','APROVADO')",
    [a.id],
  );
  if (Number(abertos) > 0) throw new ErroApi(400, "Já existe um aviso em análise neste seguro. Aguarde a resposta.");

  const [numero, [descricao]] = await Promise.all([
    novoNumero("SIN"),
    internos.protegerLote(CAMPO_SINISTRO, [pedido.descricao]),
  ]);
  const novo = await consultar(
    `INSERT INTO seguro_sinistro (numero, apolice_id, evento, data_ocorrencia, descricao_cifrada, valor_estimado)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [numero, a.id, pedido.evento, pedido.data, descricao, pedido.valor === null ? null : centavosParaTexto(pedido.valor)],
  );
  await auditoria.registrar({ acao: "SEGURO_SINISTRO", entidade: "seguro_sinistro", entidadeId: novo.insertId, resultado: "SUCESSO", usuario });
  return {
    message: `Aviso ${numero} registrado. Vamos analisar e responder aqui no app.`,
    policy: await detalhe(a.id, usuario),
  };
}

// Decisão do sinistro (lado do banco). No app de teste fica em /api/dev; em produção, seria a equipe de sinistros.
// Aprovado: paga a indenização na conta (já sem franquia). Vida e celular encerram depois de pagos.
async function decidirSinistro(sinistroId, aprovar, usuario) {
  const [s] = await consultar(
    `SELECT s.*, a.produto, a.plano, a.capital, a.conta_id, a.cliente_id, a.numero AS apolice_numero
       FROM seguro_sinistro s JOIN seguro_apolice a ON a.id = s.apolice_id
      WHERE s.id = ? AND a.cliente_id = ?`,
    [Number(sinistroId), usuario.clienteId],
  );
  if (!s) throw new ErroApi(404, "Aviso não encontrado.");
  if (s.status !== "EM_ANALISE") throw new ErroApi(400, "Este aviso já foi decidido.");

  if (!aprovar) {
    await consultar("UPDATE seguro_sinistro SET status = 'NEGADO' WHERE id = ? AND status = 'EM_ANALISE'", [s.id]);
    await auditoria.registrar({ acao: "SEGURO_SINISTRO_NEGADO", entidade: "seguro_sinistro", entidadeId: s.id, resultado: "SUCESSO", usuario });
    return { message: "Aviso negado.", paid: 0 };
  }

  const valor = regras.indenizacao(
    { produto: s.produto, capital: textoParaCentavos(s.capital) },
    { evento: s.evento, valor: s.valor_estimado === null ? null : textoParaCentavos(s.valor_estimado) },
  );
  const [descricao] = await movimentacao.cifrarDescricoes([`Indenização do seguro ${s.apolice_numero} (${s.numero})`]);
  await transacao(async (sql) => {
    const [atual] = await sql("SELECT status FROM seguro_sinistro WHERE id = ? FOR UPDATE", [s.id]);
    if (atual.status !== "EM_ANALISE") throw new ErroApi(400, "Este aviso já foi decidido.");
    let transacaoId = null;
    if (valor > 0) {
      const travadas = await movimentacao.travarContas(sql, [s.conta_id]);
      transacaoId = await movimentacao.lancar(sql, travadas[Number(s.conta_id)], {
        sentido: 1, centavos: valor, tipo: "SEGURO_INDENIZACAO", descricaoCifrada: descricao, identificador: s.numero,
      });
    }
    await sql(
      "UPDATE seguro_sinistro SET status = 'PAGO', valor_indenizado = ?, transacao_id = ? WHERE id = ?",
      [centavosParaTexto(valor), transacaoId, s.id],
    );
    if (regras.encerraAoIndenizar(s.produto)) {
      await sql(
        "UPDATE seguro_apolice SET status = 'CANCELADA', motivo_cancelamento = 'SINISTRO_INDENIZADO', cancelada_em = NOW() WHERE id = ?",
        [s.apolice_id],
      );
    }
    await auditoria.registrar(
      { acao: "SEGURO_INDENIZACAO", entidade: "seguro_sinistro", entidadeId: s.id, resultado: "SUCESSO", usuario },
      sql,
    );
  });
  return { message: `Indenização de ${reaisTexto(valor)} paga.`, paid: reaisApp(valor) };
}

// ------------------------------------------------------------ mensalidades (tarefa de hora em hora)

// Cobra uma mensalidade vencida. Devolve "paga", "suspensa", "cancelada" ou "nada".
async function cobrarMensalidade(apoliceId) {
  const apolice = (await consultar("SELECT numero, produto, proximo_vencimento FROM seguro_apolice WHERE id = ?", [apoliceId]))[0];
  if (!apolice) return "nada";
  const competencia = String(apolice.proximo_vencimento).slice(0, 10);
  const [descricao] = await movimentacao.cifrarDescricoes([
    `${regras.PRODUTOS[apolice.produto].nome} ${apolice.numero} (mensalidade ${competencia.slice(5, 7)}/${competencia.slice(0, 4)})`,
  ]);

  try {
    return await transacao(async (sql) => {
      const [a] = await sql(
        `SELECT id, conta_id, premio_total, status, proximo_vencimento, suspensa_desde,
                DATEDIFF(CURDATE(), COALESCE(suspensa_desde, proximo_vencimento)) AS dias_sem_pagar
           FROM seguro_apolice WHERE id = ? FOR UPDATE`,
        [apoliceId],
      );
      // Outra rodada já cobrou (ou cancelaram no meio do caminho).
      if (!a || a.status === "CANCELADA" || String(a.proximo_vencimento).slice(0, 10) !== competencia
        || competencia > hoje()) return "nada";

      const travadas = await movimentacao.travarContas(sql, [a.conta_id]);
      const conta = travadas[Number(a.conta_id)];
      const valor = textoParaCentavos(a.premio_total);

      if (conta.saldo < valor) {
        // Sem saldo: suspende a cobertura; com 60 dias sem pagar, cancela.
        if (Number(a.dias_sem_pagar) >= regras.DIAS_ATE_CANCELAR_SEM_PAGAMENTO) {
          await sql(
            "UPDATE seguro_apolice SET status = 'CANCELADA', motivo_cancelamento = 'INADIMPLENCIA', cancelada_em = NOW() WHERE id = ?",
            [a.id],
          );
          await auditoria.registrar({ acao: "SEGURO_CANCELADO_INADIMPLENCIA", entidade: "seguro_apolice", entidadeId: a.id, resultado: "SUCESSO", usuario: null }, sql);
          return "cancelada";
        }
        await sql(
          "UPDATE seguro_apolice SET status = 'SUSPENSA', suspensa_desde = COALESCE(suspensa_desde, proximo_vencimento) WHERE id = ?",
          [a.id],
        );
        return "suspensa";
      }

      const transacaoId = await movimentacao.lancar(sql, conta, {
        sentido: -1, centavos: valor, tipo: "SEGURO_PREMIO", descricaoCifrada: descricao, identificador: `SEGM-${a.id}-${competencia}`,
      });
      await sql(
        "INSERT INTO seguro_pagamento (apolice_id, competencia, valor, transacao_id) VALUES (?, ?, ?, ?)",
        [a.id, competencia, centavosParaTexto(valor), transacaoId],
      );
      await sql(
        "UPDATE seguro_apolice SET status = 'ATIVA', suspensa_desde = NULL, proximo_vencimento = ? WHERE id = ?",
        [somarMeses(competencia, 1), a.id],
      );
      return "paga";
    });
  } catch (erro) {
    // Esse mês já estava pago (índice único da competência): não cobra de novo. Qualquer outro erro aparece.
    if (erro.code === "ER_DUP_ENTRY" && String(erro.message).includes("uq_seguro_pagamento_mes")) return "nada";
    throw erro;
  }
}

module.exports = {
  listar, simular, contratar, detalhe, apoliceAceita, cancelar, abrirSinistro, decidirSinistro, cobrarMensalidade,
  PRODUTO_APP, STATUS_APP,
};
