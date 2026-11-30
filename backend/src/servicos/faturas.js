// Fatura do cartão de crédito: compras, fechamento, pagamento e rotativo.
//
// As contas de datas e juros ficam em credito/fatura.js (funções puras). Aqui fica o que depende
// do banco de dados, do dinheiro e da criptografia:
//
//   - Limite usado = soma de TODOS os lançamentos das faturas do cliente (compras e parcelas futuras
//     somam; pagamentos subtraem). Limite disponível = limite que o banco calcula - usado.
//   - Compra: só com cartão ativo (bloqueado, vencido ou corporativo não ativado não compra).
//     O valor não passa do limite do cartão nem do disponível. A conta é refeita DENTRO da transação,
//     com o cliente travado (FOR UPDATE): duas compras ao mesmo tempo não passam juntas do limite.
//   - O nome da loja e a descrição de cada linha da fatura ficam CIFRADOS.
//   - Pagar: sai do saldo da conta (nunca do limite da conta), pede a senha e fica na auditoria.
//   - Fechamento e vencimento são conferidos a cada consulta e de hora em hora (tarefas/faturas.js):
//     o que não foi pago vai para a próxima fatura com os encargos do rotativo.
//   - Próximas faturas: as dos meses seguintes (com parcelas) aparecem na lista e podem ser pagas antes
//     ("adiantar"). As parcelas futuras de uma compra também podem ser trazidas para a fatura atual
//     ("antecipar parcelas"): o total não muda, porque o parcelado do Parabon não tem juros para quem compra.
//   - No corporativo, quem paga a fatura é a EMPRESA (dona do cartão), mesmo quando o funcionário compra.

"use strict";

const { consultar, transacao } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { centavosParaTexto, textoParaCentavos, centavosParaReais, valorDoAppParaCentavos } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const { hoje } = require("../credito/regras");
const regras = require("../credito/fatura");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const cartoes = require("./cartoes");
const movimentacao = require("./movimentacao");

const CAMPO_LOJA = "cartao_compra_loja";
const CAMPO_LINHA = "fatura_lancamento";

const CATEGORIAS = ["MERCADO", "RESTAURANTE", "TRANSPORTE", "COMBUSTIVEL", "SAUDE", "LAZER",
  "SERVICOS", "COMPRAS", "EDUCACAO", "VIAGEM", "OUTROS"];
const STATUS_APP = { ABERTA: "OPEN", FECHADA: "CLOSED", PAGA: "PAID", ROLADA: "ROLLED" };
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const reaisApp = (centavos) => centavosParaReais(centavos);
const reaisTexto = (centavos) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const nomeDoMes = (referencia) => `${MESES[Number(referencia.slice(5, 7)) - 1]}/${referencia.slice(0, 4)}`;

async function novoCodigo() {
  const bytes = await internos.bytesAleatorios();
  return `CMP-${hoje().replace(/-/g, "")}-${bytes.subarray(0, 3).toString("hex").toUpperCase()}`;
}

// ------------------------------------------------------------ configuração e faturas

async function diaDeVencimento(clienteId, sql = consultar) {
  const [linha] = await sql("SELECT dia_vencimento FROM fatura_config WHERE cliente_id = ?", [clienteId]);
  return linha ? Number(linha.dia_vencimento) : 10; // padrão: dia 10
}

// A fatura que está recebendo compras agora: a do mês (pela data de hoje) ou, se ela já fechou
// ou foi paga/rolada, a próxima que ainda está ABERTA. Só lê (não cria nada).
async function referenciaAberta(clienteId, dia, sql = consultar) {
  let referencia = regras.referenciaDaCompra(hoje(), dia);
  for (let i = 0; i < 3; i += 1) {
    const [f] = await sql("SELECT status FROM cartao_fatura WHERE cliente_id = ? AND referencia = ?", [clienteId, referencia]);
    if (!f || f.status === "ABERTA") return referencia;
    referencia = regras.somarMesesReferencia(referencia, 1);
  }
  return referencia;
}

// Trava do cliente para operações do cartão (compra, contestação): quem chega depois espera na fila.
// Usa a linha de configuração da fatura do cliente (o app só LÊ a tabela de clientes, de propósito:
// menor permissão possível; travar exige permissão de alterar).
async function travarCliente(sql, clienteId) {
  await sql("INSERT IGNORE INTO fatura_config (cliente_id) VALUES (?)", [clienteId]);
  await sql("SELECT cliente_id FROM fatura_config WHERE cliente_id = ? FOR UPDATE", [clienteId]);
}

// Cria a fatura do mês se ainda não existir (as datas valem do jeito que estavam na criação).
async function garantirFatura(sql, { clienteId, contaId, referencia, dia }) {
  const d = regras.datasDaFatura(referencia, dia);
  await sql(
    `INSERT IGNORE INTO cartao_fatura (cliente_id, conta_id, referencia, fechamento, vencimento)
     VALUES (?, ?, ?, ?, ?)`,
    [clienteId, contaId, referencia, d.fechamento, d.vencimento],
  );
  const [fatura] = await sql(
    "SELECT id, referencia, status, fechamento, vencimento, conta_id FROM cartao_fatura WHERE cliente_id = ? AND referencia = ?",
    [clienteId, referencia],
  );
  return fatura;
}

const somaDaFatura = async (sql, faturaId) =>
  textoParaCentavos((await sql("SELECT COALESCE(SUM(valor), 0) AS total FROM fatura_lancamento WHERE fatura_id = ?", [faturaId]))[0].total);

// Quanto o cliente deve no cartão (o "limite usado"): soma de todos os lançamentos.
async function limiteUsado(clienteId, sql = consultar) {
  const [linha] = await sql(
    `SELECT COALESCE(SUM(l.valor), 0) AS usado
       FROM fatura_lancamento l JOIN cartao_fatura f ON f.id = l.fatura_id
      WHERE f.cliente_id = ?`,
    [clienteId],
  );
  return Math.max(0, textoParaCentavos(linha.usado));
}

// Fecha as faturas que passaram do fechamento e "rola" as que venceram sem pagamento total.
async function atualizarFaturas(clienteId) {
  await consultar(
    "UPDATE cartao_fatura SET status = 'FECHADA' WHERE cliente_id = ? AND status = 'ABERTA' AND fechamento <= CURDATE()",
    [clienteId],
  );
  // Fechou zerada (ou já paga antes do fechamento): não há nada a pagar.
  await consultar(
    `UPDATE cartao_fatura f SET f.status = 'PAGA'
      WHERE f.cliente_id = ? AND f.status = 'FECHADA'
        AND COALESCE((SELECT SUM(l.valor) FROM fatura_lancamento l WHERE l.fatura_id = f.id), 0) <= 0`,
    [clienteId],
  );

  const vencidas = await consultar(
    `SELECT id, referencia, conta_id FROM cartao_fatura
      WHERE cliente_id = ? AND status = 'FECHADA' AND vencimento < CURDATE() ORDER BY vencimento`,
    [clienteId],
  );
  for (const f of vencidas) await rolarFatura(clienteId, f);
}

// Venceu sem pagar tudo: o saldo vai para a próxima fatura com juros do rotativo, IOF e, se pagou
// menos que o mínimo, multa e mora. A fatura antiga fica "ROLADA" (o histórico continua lá).
async function rolarFatura(clienteId, f) {
  const linhas = await consultar("SELECT tipo, valor FROM fatura_lancamento WHERE fatura_id = ?", [f.id]);
  const saldo = linhas.reduce((s, l) => s + textoParaCentavos(l.valor), 0);
  const pago = -linhas.filter((l) => l.tipo === "PAGAMENTO").reduce((s, l) => s + textoParaCentavos(l.valor), 0);
  const jaCobrado = linhas.filter((l) => ["JUROS_ROTATIVO", "MULTA", "MORA"].includes(l.tipo))
    .reduce((s, l) => s + textoParaCentavos(l.valor), 0);
  const minimo = regras.pagamentoMinimo(saldo + pago);
  const encargos = regras.encargosDoRotativo({ saldo, pagoNoCiclo: pago, minimo, dividaOriginal: saldo - jaCobrado, jaCobrado });
  const proxima = regras.somarMesesReferencia(f.referencia, 1);

  // Textos cifrados antes da transação (é chamada de rede).
  const textos = [
    `Saldo levado para a fatura de ${nomeDoMes(proxima)}`,
    `Saldo não pago da fatura de ${nomeDoMes(f.referencia)}`,
    `Juros do rotativo (${String(regras.JUROS_ROTATIVO_MES * 100).replace(".", ",")}% ao mês)`,
    "IOF do rotativo",
    "Multa por pagar menos que o mínimo (2%)",
    "Juros de mora (1% ao mês)",
  ];
  const cifrados = await internos.protegerLote(CAMPO_LINHA, textos);
  const hojeIso = hoje();

  await transacao(async (sql) => {
    const [atual] = await sql("SELECT status FROM cartao_fatura WHERE id = ? FOR UPDATE", [f.id]);
    if (atual.status !== "FECHADA") return;
    // Conferência: se algo mudou desde a leitura (um pagamento agora), deixa para a próxima rodada.
    if ((await somaDaFatura(sql, f.id)) !== saldo) return;
    if (saldo <= 0) {
      await sql("UPDATE cartao_fatura SET status = 'PAGA' WHERE id = ?", [f.id]);
      return;
    }
    const dia = await diaDeVencimento(clienteId, sql);
    const nova = await garantirFatura(sql, { clienteId, contaId: f.conta_id, referencia: proxima, dia });
    const inserir = (faturaId, tipo, valor, i) => sql(
      "INSERT INTO fatura_lancamento (fatura_id, tipo, descricao_cifrada, valor, data) VALUES (?, ?, ?, ?, ?)",
      [faturaId, tipo, cifrados[i], centavosParaTexto(valor), hojeIso],
    );
    await inserir(f.id, "SALDO_TRANSFERIDO", -saldo, 0);
    await inserir(nova.id, "SALDO_ANTERIOR", saldo, 1);
    if (encargos.juros) await inserir(nova.id, "JUROS_ROTATIVO", encargos.juros, 2);
    if (encargos.iof) await inserir(nova.id, "IOF", encargos.iof, 3);
    if (encargos.multa) await inserir(nova.id, "MULTA", encargos.multa, 4);
    if (encargos.mora) await inserir(nova.id, "MORA", encargos.mora, 5);
    await sql("UPDATE cartao_fatura SET status = 'ROLADA' WHERE id = ?", [f.id]);
    await auditoria.registrar(
      { acao: "FATURA_ROTATIVO", entidade: "cartao_fatura", entidadeId: f.id, resultado: "SUCESSO", usuario: { clienteId } },
      sql,
    );
  });
}

// ------------------------------------------------------------ leitura

function faturaParaApp(f, total, pago) {
  const bruto = total + pago; // quanto a fatura somou antes dos pagamentos
  return {
    id: Number(f.id),
    reference: f.referencia,
    monthName: nomeDoMes(f.referencia),
    status: STATUS_APP[f.status],
    closingDate: formatar.data(f.fechamento),
    dueDate: formatar.data(f.vencimento),
    total: reaisApp(Math.max(total, 0)),
    paid: reaisApp(pago),
    minimum: reaisApp(f.status === "PAGA" || f.status === "ROLADA" ? 0 : regras.pagamentoMinimo(Math.max(total, 0))),
    gross: reaisApp(bruto),
    canPay: (f.status === "ABERTA" || f.status === "FECHADA") && total > 0,
  };
}

// Resumo para a tela inicial e o topo da tela da fatura.
async function resumo(usuario) {
  await atualizarFaturas(usuario.clienteId);
  const [faturas, { analise }, dia, usado] = await Promise.all([
    consultar(
      `SELECT f.id, f.referencia, f.status, f.fechamento, f.vencimento,
              COALESCE(SUM(l.valor), 0) AS total,
              COALESCE(-SUM(CASE WHEN l.tipo = 'PAGAMENTO' THEN l.valor ELSE 0 END), 0) AS pago,
              COUNT(l.id) AS linhas
         FROM cartao_fatura f LEFT JOIN fatura_lancamento l ON l.fatura_id = f.id
        WHERE f.cliente_id = ? GROUP BY f.id ORDER BY f.referencia DESC LIMIT 24`,
      [usuario.clienteId],
    ),
    cartoes.analisar(usuario.clienteId),
    diaDeVencimento(usuario.clienteId),
    limiteUsado(usuario.clienteId),
  ]);
  const lista = faturas.map((f) => faturaParaApp(f, textoParaCentavos(f.total), textoParaCentavos(f.pago)));

  // A fatura "da vez": a mais antiga que ainda tem algo a pagar; senão, a aberta do mês.
  const aPagar = [...lista].reverse().find((f) => f.status === "CLOSED" && f.canPay) || null;
  const referenciaAtual = regras.referenciaDaCompra(hoje(), dia);
  const atual = lista.find((f) => f.reference === referenciaAtual)
    || { reference: referenciaAtual, monthName: nomeDoMes(referenciaAtual), status: "OPEN", total: 0, paid: 0, minimum: 0,
      closingDate: formatar.data(regras.datasDaFatura(referenciaAtual, dia).fechamento),
      dueDate: formatar.data(regras.datasDaFatura(referenciaAtual, dia).vencimento), canPay: false, id: null };

  return {
    dueDay: dia,
    dueDayOptions: regras.DIAS_VENCIMENTO,
    // "Melhor dia de compra": o dia do fechamento (a compra cai na fatura seguinte).
    bestPurchaseDay: Number(regras.datasDaFatura(referenciaAtual, dia).fechamento.slice(8, 10)),
    limit: {
      total: reaisApp(analise.limiteTotal),
      used: reaisApp(usado),
      available: reaisApp(Math.max(0, analise.limiteTotal - usado)),
      reason: analise.motivo,
    },
    toPay: aPagar,
    current: atual,
    // Faturas dos meses depois da atual (parcelas já lançadas). Dá para pagar antes ("adiantar").
    upcoming: lista.filter((f) => f.reference > referenciaAtual).sort((a, b) => a.reference.localeCompare(b.reference)),
    upcomingTotal: reaisApp(lista.filter((f) => f.reference > referenciaAtual)
      .reduce((s, f) => s + Math.round(Math.max(f.total, 0) * 100), 0)),
    invoices: lista,
  };
}

// Uma fatura com todas as linhas, uma por uma.
async function detalhe(referencia, usuario) {
  if (!/^\d{4}-\d{2}$/.test(String(referencia))) throw new ErroApi(404, "Fatura não encontrada.");
  await atualizarFaturas(usuario.clienteId);
  const [f] = await consultar(
    "SELECT id, referencia, status, fechamento, vencimento FROM cartao_fatura WHERE cliente_id = ? AND referencia = ?",
    [usuario.clienteId, referencia],
  );
  if (!f) {
    // Mês sem compras ainda: mostra a fatura vazia com as datas que ela terá.
    const d = regras.datasDaFatura(referencia, await diaDeVencimento(usuario.clienteId));
    return {
      invoice: faturaParaApp({ id: 0, referencia, status: "ABERTA", fechamento: d.fechamento, vencimento: d.vencimento }, 0, 0),
      byCategory: [],
      items: [],
    };
  }
  const linhas = await consultar(
    `SELECT l.id, l.tipo, l.descricao_cifrada, l.valor, l.parcela_numero, l.parcela_total, l.data, l.compra_id,
            DATE_FORMAT(c.data_compra, '%Y-%m-%d') AS data_compra, c.status AS compra_status,
            c.categoria, c.codigo, c.estabelecimento_cifrado, c.valor AS valor_compra, ce.final AS cartao_final, ce.tipo AS cartao_tipo
       FROM fatura_lancamento l
       LEFT JOIN cartao_compra c ON c.id = l.compra_id
       LEFT JOIN cartao_emitido ce ON ce.id = c.cartao_id
      WHERE l.fatura_id = ? ORDER BY l.data DESC, l.id DESC`,
    [f.id],
  );
  const [descricoes, lojas] = await Promise.all([
    internos.abrirLote(CAMPO_LINHA, linhas.map((l) => l.descricao_cifrada)),
    internos.abrirLote(CAMPO_LOJA, linhas.map((l) => l.estabelecimento_cifrado)),
  ]);
  // Contexto e contestação das compras (uma compra parcelada aparece em várias faturas: mesma anotação).
  const contestacoes = require("./contestacoes"); // aqui para não criar ciclo na carga
  const idsCompras = [...new Set(linhas.filter((l) => l.compra_id).map((l) => Number(l.compra_id)))];
  const referenciaAtual = await referenciaAberta(usuario.clienteId, await diaDeVencimento(usuario.clienteId));
  const futuras = new Map();
  if (idsCompras.length) {
    const linhasFuturas = await consultar(
      `SELECT l.compra_id, COUNT(*) AS parcelas, SUM(l.valor) AS total
         FROM fatura_lancamento l JOIN cartao_fatura f ON f.id = l.fatura_id
        WHERE f.cliente_id = ? AND l.compra_id IN (?) AND l.tipo = 'COMPRA' AND f.referencia > ? AND f.status = 'ABERTA'
        GROUP BY l.compra_id`,
      [usuario.clienteId, idsCompras, referenciaAtual],
    );
    for (const x of linhasFuturas) futuras.set(Number(x.compra_id), { count: Number(x.parcelas), total: formatar.reais(x.total) });
  }
  const info = await contestacoes.infoDosItens("compra_id", idsCompras, usuario.clienteId);
  const hojeIso = hoje();

  const total = linhas.reduce((s, l) => s + textoParaCentavos(l.valor), 0);
  const pago = -linhas.filter((l) => l.tipo === "PAGAMENTO").reduce((s, l) => s + textoParaCentavos(l.valor), 0);

  // Quanto saiu por categoria (só compras), para o resumo da fatura.
  const porCategoria = {};
  linhas.filter((l) => l.tipo === "COMPRA").forEach((l) => {
    porCategoria[l.categoria] = (porCategoria[l.categoria] || 0) + textoParaCentavos(l.valor);
  });

  return {
    invoice: faturaParaApp(f, total, pago),
    byCategory: Object.entries(porCategoria).sort((a, b) => b[1] - a[1]).map(([c, v]) => ({ category: c, amount: reaisApp(v) })),
    items: linhas.map((l, i) => ({
      id: Number(l.id),
      kind: l.tipo,
      title: lojas[i] || descricoes[i],
      description: descricoes[i],
      category: l.categoria || null,
      amount: formatar.reais(l.valor),
      installment: l.parcela_total > 1 ? { number: l.parcela_numero, total: l.parcela_total } : null,
      purchaseTotal: formatar.reais(l.valor_compra),
      cardLast4: l.cartao_final || null,
      date: formatar.data(l.data),
      code: l.codigo || null,
      purchaseId: l.compra_id ? Number(l.compra_id) : null,
      context: l.compra_id ? info.get(Number(l.compra_id))?.context || null : null,
      dispute: l.compra_id ? info.get(Number(l.compra_id))?.dispute || null : null,
      // Parcelas desta compra que ainda vão cair em faturas futuras (dá para antecipar).
      futureInstallments: l.compra_id ? futuras.get(Number(l.compra_id)) || null : null,
      canDispute: Boolean(l.compra_id) && l.compra_status === "APROVADA"
        && info.get(Number(l.compra_id))?.dispute?.status !== "IN_REVIEW"
        && contestacoes.podeContestar({ tipo: "COMPRA_CARTAO", data: l.data_compra, saida: true }, hojeIso),
    })),
  };
}

// ------------------------------------------------------------ compra

// Compra no cartão em duas partes:
//   prepararCompra  confere tudo e faz as chamadas de rede (cifrar) ANTES de abrir a transação do banco;
//   gravarCompra    grava dentro de uma transação (de quem chamar), com o limite conferido de novo.
// Assim a maquininha consegue gravar a compra e o crédito de quem vendeu na MESMA transação.
async function prepararCompra(corpo, usuario) {
  const { linha, papel } = await cartoes.acessar(corpo?.cardId, usuario);
  if (!cartoes.usavel(linha) || linha.status !== "ATIVO") {
    throw new ErroApi(400, linha.status === "BLOQUEADO" ? "Cartão bloqueado: compra negada." : "Este cartão não pode comprar agora.");
  }
  const erros = {};
  const loja = String(corpo?.merchant ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (loja.length < 2) erros.merchant = "Informe o nome da loja.";
  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (centavos === null || centavos <= 0) erros.amount = "Informe o valor da compra.";
  const parcelas = Number(corpo?.installments ?? 1);
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > regras.MAXIMO_PARCELAS) erros.installments = "De 1 a 12 parcelas.";
  const categoria = CATEGORIAS.includes(corpo?.category) ? corpo.category : "OUTROS";
  // Data opcional (só para testar meses anteriores): DD-MM-AAAA, nunca no futuro.
  let dataIso = hoje();
  if (corpo?.date) {
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(corpo.date));
    if (!m || `${m[3]}-${m[2]}-${m[1]}` > hoje()) erros.date = "Data no formato DD-MM-AAAA, até hoje.";
    else dataIso = `${m[3]}-${m[2]}-${m[1]}`;
  }
  if (Object.keys(erros).length) throw erroDeValidacao(erros);

  // A fatura é sempre do DONO do cartão (no corporativo, a empresa).
  const dono = Number(linha.cliente_id);
  const { analise } = await cartoes.analisar(dono);
  const limiteDoCartao = Math.min(textoParaCentavos(linha.limite), analise.porTipo[linha.tipo] ?? 0);
  if (centavos > limiteDoCartao) throw new ErroApi(400, `Compra acima do limite deste cartão (${reaisTexto(limiteDoCartao)}).`);

  const dia = await diaDeVencimento(dono);
  const plano = regras.planoDaCompra(dataIso, centavos, parcelas, dia);
  const codigo = await novoCodigo();
  const [[lojaCifrada], descricoes] = await Promise.all([
    internos.protegerLote(CAMPO_LOJA, [loja]),
    internos.protegerLote(CAMPO_LINHA, plano.map((p) => (parcelas > 1 ? `${loja} (${p.numero}/${p.total})` : loja))),
  ]);
  return { linha, papel, dono, analise, centavos, parcelas, categoria, dataIso, dia, plano, codigo, lojaCifrada, descricoes };
}

async function gravarCompra(sql, ctx, usuario) {
  const { linha, dono, analise, centavos, parcelas, categoria, dataIso, dia, plano, codigo, lojaCifrada, descricoes } = ctx;
  {
    // Trava o dono: compras ao mesmo tempo esperam na fila e a conta do limite fica certa.
    await travarCliente(sql, dono);
    const usado = await limiteUsado(dono, sql);
    if (usado + centavos > analise.limiteTotal) {
      throw new ErroApi(400, `Limite insuficiente. Disponível: ${reaisTexto(Math.max(0, analise.limiteTotal - usado))}.`);
    }
    const nova = await sql(
      `INSERT INTO cartao_compra (codigo, cartao_id, cliente_id, estabelecimento_cifrado, categoria, valor, parcelas, data_compra)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [codigo, linha.id, dono, lojaCifrada, categoria, centavosParaTexto(centavos), parcelas, `${dataIso} ${new Date().toTimeString().slice(0, 8)}`],
    );
    for (const [i, p] of plano.entries()) {
      const fatura = await garantirFatura(sql, { clienteId: dono, contaId: linha.conta_id, referencia: p.referencia, dia });
      await sql(
        `INSERT INTO fatura_lancamento (fatura_id, compra_id, tipo, descricao_cifrada, valor, parcela_numero, parcela_total, data)
         VALUES (?, ?, 'COMPRA', ?, ?, ?, ?, ?)`,
        [fatura.id, nova.insertId, descricoes[i], centavosParaTexto(p.valor), p.numero, p.total, dataIso],
      );
    }
    await auditoria.registrar({ acao: "CARTAO_COMPRA", entidade: "cartao_compra", entidadeId: nova.insertId, resultado: "SUCESSO", usuario }, sql);
    return nova.insertId;
  }
}

// Registra uma compra no cartão (ferramenta de teste e maquininha).
async function registrarCompra(corpo, usuario) {
  const ctx = await prepararCompra(corpo, usuario);
  const { plano, parcelas, codigo, papel } = ctx;
  const compraId = await transacao((sql) => gravarCompra(sql, ctx, usuario));

  return {
    message: parcelas > 1
      ? `Compra aprovada: ${parcelas}x de ${reaisTexto(plano[1].valor)} (1ª em ${nomeDoMes(plano[0].referencia)}).`
      : `Compra aprovada na fatura de ${nomeDoMes(plano[0].referencia)}.`,
    purchase: { id: compraId, code: codigo, role: papel === "DONO" ? "OWNER" : "HOLDER" },
  };
}

// ------------------------------------------------------------ pagar e configurar

async function pagar(referencia, corpo, usuario) {
  if (!/^\d{4}-\d{2}$/.test(String(referencia))) throw new ErroApi(404, "Fatura não encontrada.");
  await atualizarFaturas(usuario.clienteId);
  const [f] = await consultar(
    "SELECT id, referencia, status, conta_id FROM cartao_fatura WHERE cliente_id = ? AND referencia = ?",
    [usuario.clienteId, referencia],
  );
  if (!f) throw new ErroApi(404, "Fatura não encontrada.");
  if (f.status === "PAGA" || f.status === "ROLADA") throw new ErroApi(400, "Esta fatura não tem nada a pagar.");

  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (centavos === null || centavos <= 0) throw erroDeValidacao({ amount: "Informe quanto quer pagar." });
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha." });
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const [[descConta], [descLinha]] = await Promise.all([
    movimentacao.cifrarDescricoes([`Pagamento da fatura do cartão (${nomeDoMes(referencia)})`]),
    internos.protegerLote(CAMPO_LINHA, ["Pagamento recebido. Obrigado!"]),
  ]);

  let restante;
  try {
    restante = await transacao(async (sql) => {
      const [atual] = await sql("SELECT status FROM cartao_fatura WHERE id = ? FOR UPDATE", [f.id]);
      if (atual.status === "PAGA" || atual.status === "ROLADA") throw new ErroApi(400, "Esta fatura não tem nada a pagar.");
      const total = await somaDaFatura(sql, f.id);
      if (centavos > total) throw erroDeValidacao({ amount: `O máximo a pagar é ${reaisTexto(total)}.` });

      const travadas = await movimentacao.travarContas(sql, [f.conta_id]);
      const conta = travadas[Number(f.conta_id)];
      if (conta.saldo < centavos) throw new ErroApi(400, "Saldo insuficiente para esse pagamento.");
      const transacaoId = await movimentacao.lancar(sql, conta, {
        sentido: -1, centavos, tipo: "FATURA_PAGAMENTO", descricaoCifrada: descConta, identificador: `FAT-${f.id}-${Date.now()}`,
      });
      await sql(
        `INSERT INTO fatura_lancamento (fatura_id, tipo, descricao_cifrada, valor, data, transacao_id)
         VALUES (?, 'PAGAMENTO', ?, ?, CURDATE(), ?)`,
        [f.id, descLinha, centavosParaTexto(-centavos), transacaoId],
      );
      const sobra = total - centavos;
      if (sobra <= 0 && atual.status === "FECHADA") await sql("UPDATE cartao_fatura SET status = 'PAGA' WHERE id = ?", [f.id]);
      await auditoria.registrar({ acao: "FATURA_PAGAR", entidade: "cartao_fatura", entidadeId: f.id, resultado: "SUCESSO", usuario }, sql);
      return sobra;
    });
  } catch (erro) {
    if (erro.message === "Saldo insuficiente.") throw new ErroApi(400, "Saldo insuficiente para esse pagamento.");
    throw erro;
  }
  return {
    message: restante > 0
      ? `Pagamento de ${reaisTexto(centavos)} feito. Ainda faltam ${reaisTexto(restante)} nesta fatura.`
      : "Fatura paga. Seu limite já foi liberado.",
    remaining: reaisApp(restante),
  };
}

// Antecipa as parcelas futuras de uma compra: elas saem das faturas dos próximos meses e entram
// na fatura atual (a que está recebendo compras). Como o parcelado não tem juros para quem compra,
// o valor é o mesmo; o que muda é só o mês em que se paga. O limite não muda (já estava reservado).
async function anteciparParcelas(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Compra não encontrada.");
  await atualizarFaturas(usuario.clienteId);
  const [compra] = await consultar(
    "SELECT id FROM cartao_compra WHERE id = ? AND cliente_id = ? AND status = 'APROVADA'",
    [id, usuario.clienteId],
  );
  if (!compra) throw new ErroApi(404, "Compra não encontrada.");
  const dia = await diaDeVencimento(usuario.clienteId);
  const conta = await contas.contaPrincipal(usuario.clienteId);
  let referenciaAtual;

  const resultado = await transacao(async (sql) => {
    await travarCliente(sql, usuario.clienteId);
    referenciaAtual = await referenciaAberta(usuario.clienteId, dia, sql);
    const atual = await garantirFatura(sql, { clienteId: usuario.clienteId, contaId: conta.id, referencia: referenciaAtual, dia });
    if (atual.status !== "ABERTA") throw new ErroApi(400, "Nenhuma fatura aberta agora. Tente de novo mais tarde.");
    const futuras = await sql(
      `SELECT l.id, l.valor FROM fatura_lancamento l JOIN cartao_fatura f ON f.id = l.fatura_id
        WHERE f.cliente_id = ? AND l.compra_id = ? AND l.tipo = 'COMPRA' AND f.referencia > ? AND f.status = 'ABERTA'
        FOR UPDATE`,
      [usuario.clienteId, id, referenciaAtual],
    );
    if (!futuras.length) throw new ErroApi(400, "Esta compra não tem parcelas futuras para antecipar.");
    await sql("UPDATE fatura_lancamento SET fatura_id = ? WHERE id IN (?)", [atual.id, futuras.map((l) => l.id)]);
    await auditoria.registrar({ acao: "FATURA_ANTECIPAR_PARCELAS", entidade: "cartao_compra", entidadeId: id, resultado: "SUCESSO", usuario }, sql);
    return { quantidade: futuras.length, total: futuras.reduce((s, l) => s + textoParaCentavos(l.valor), 0) };
  });

  return {
    message: `${resultado.quantidade} parcela(s) antecipada(s) para a fatura de ${nomeDoMes(referenciaAtual)}: ${reaisTexto(resultado.total)}.`,
    moved: resultado.quantidade,
    amount: reaisApp(resultado.total),
    reference: referenciaAtual,
  };
}

// Muda o dia do vencimento. Vale para as faturas que ainda não foram criadas (as que já existem
// mantêm as datas, para ninguém ser pego de surpresa).
async function definirVencimento(corpo, usuario) {
  const dia = Number(corpo?.dueDay);
  if (!regras.DIAS_VENCIMENTO.includes(dia)) throw erroDeValidacao({ dueDay: "Escolha um dos dias da lista." });
  await consultar(
    "INSERT INTO fatura_config (cliente_id, dia_vencimento) VALUES (?, ?) ON DUPLICATE KEY UPDATE dia_vencimento = VALUES(dia_vencimento)",
    [usuario.clienteId, dia],
  );
  await auditoria.registrar({ acao: "FATURA_VENCIMENTO", entidade: "fatura_config", entidadeId: usuario.clienteId, resultado: "SUCESSO", usuario });
  return { message: `Vencimento no dia ${dia}. Vale a partir das próximas faturas.`, dueDay: dia };
}

// Para a tarefa de hora em hora: clientes que têm fatura para fechar ou rolar.
async function clientesComFaturaPendente() {
  const linhas = await consultar(
    `SELECT DISTINCT cliente_id FROM cartao_fatura
      WHERE (status = 'ABERTA' AND fechamento <= CURDATE()) OR (status = 'FECHADA' AND vencimento < CURDATE())`,
  );
  return linhas.map((l) => Number(l.cliente_id));
}

module.exports = {
  resumo, detalhe, registrarCompra, pagar, definirVencimento, anteciparParcelas, atualizarFaturas, limiteUsado, clientesComFaturaPendente,
  CATEGORIAS,
  // Usados pela contestação (crédito provisório na fatura da vez).
  garantirFatura, diaDeVencimento, CAMPO_LINHA, travarCliente,
  // Usados pela maquininha (compra + venda na mesma transação).
  prepararCompra, gravarCompra, nomeDoMes,
};
