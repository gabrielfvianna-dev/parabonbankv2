// Cartões: criar, listar, ver os dados (com senha) e controlar (limite, bloqueio, aproximação, cancelar).
//
// Tipos:
//   VIRTUAL      vale até a validade impressa (5 anos).
//   VIRTUAL_24H  para uma compra rápida: para de funcionar 24 horas depois de criado.
//   CORPORATIVO  só conta de empresa (CNPJ). A empresa cadastra para um funcionário (nome + CPF).
//                O cartão é da empresa (fica na conta CNPJ), mas APARECE PARA O FUNCIONÁRIO no app dele.
//
// Quem pode mexer no cartão ("papel"):
//   DONO     a conta que emitiu (no corporativo, a empresa). Pode tudo: limite, bloquear, cancelar...
//   TITULAR  o funcionário do cartão corporativo. É reconhecido pelo CPF, comparando índices cegos
//            (HMAC) — o CPF nunca é comparado em texto aberto. Ele pode:
//              ativar (com a senha dele), ver os dados (depois de ativar), bloquear, desbloquear o que
//              ELE bloqueou e ligar/desligar a aproximação.
//            Não pode: mudar limite, cancelar, nem desbloquear um bloqueio feito pela empresa.
//
// Regras de segurança:
//   - Número, validade, nome impresso e dados do funcionário vão cifrados para o banco (serviço de criptografia).
//   - Só os 4 últimos números ficam abertos. O CVV nem é guardado: é calculado quando a pessoa pede para ver.
//   - Ver os dados completos exige a senha (e fica na auditoria).
//   - Quanto de limite existe é o banco que calcula (credito/limiteCartao.js) a partir do que aconteceu
//     de verdade na conta DONA. A pessoa só escolhe quanto usar em cada cartão, sempre abaixo disso.
//   - O cálculo é refeito em toda criação, mudança de limite e listagem: se cair, o cartão acompanha na hora.
//   - Cartão de outra pessoa responde igual a cartão inexistente (404): ninguém descobre ids alheios.

"use strict";

const { consultar } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { valorDoAppParaCentavos, centavosParaTexto, textoParaCentavos } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const cartao = require("../utils/cartao");
const { cpfValido, somenteDigitos } = require("../validacoes/pix");
const { hoje } = require("../credito/regras");
const limiteCartao = require("../credito/limiteCartao");
const internos = require("./internos");
const auditoria = require("./auditoria");
const contas = require("./contas");
const credito = require("./credito");
const { config } = require("../config");

// Nomes que o app usa <-> nomes do banco de dados.
const TIPO_DO_APP = { VIRTUAL: "VIRTUAL", VIRTUAL_24H: "VIRTUAL_24H", CORPORATE: "CORPORATIVO" };
const TIPO_APP = { VIRTUAL: "VIRTUAL", VIRTUAL_24H: "VIRTUAL_24H", CORPORATIVO: "CORPORATE" };
const NOMES = { VIRTUAL: "Cartão virtual", VIRTUAL_24H: "Cartão virtual 24 h", CORPORATIVO: "Cartão corporativo" };

// Quais cartões cada tipo de conta pode CRIAR (o corporativo é só de empresa).
const TIPOS_POR_PESSOA = { PF: ["VIRTUAL", "VIRTUAL_24H"], PJ: ["VIRTUAL", "VIRTUAL_24H", "CORPORATIVO"] };

// Quantos cartões valendo (não cancelados nem vencidos) cada conta pode ter.
const MAXIMO_CARTOES = { PF: 5, PJ: 30 };

const DONO = "DONO";
const TITULAR = "TITULAR";

const reaisApp = (centavos) => Number(centavosParaTexto(centavos)); // 12345 -> 123.45 (número para o app)
const reaisTexto = (centavos) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Sempre com o apelido "ce" (cartao_emitido), para poder juntar com a tabela de clientes sem confusão.
const COLUNAS = `ce.id, ce.conta_id, ce.cliente_id, ce.tipo, ce.numero_cifrado, ce.final, ce.validade_cifrada,
  ce.nome_impresso_cifrado, ce.titular_nome_cifrado, ce.titular_cpf_cifrado, ce.limite, ce.aproximacao, ce.status,
  ce.bloqueado_por, ce.ativado_em, ce.expira_em, ce.criado_em,
  (ce.expira_em IS NOT NULL AND ce.expira_em <= NOW()) AS vencido`;

// O CPF de quem está logado vira índice cego dentro do próprio SQL (subconsulta no cadastro).
// Só conta de pessoa (PF) pode ser titular de cartão corporativo.
const MEU_CPF_HASH = "(SELECT cpf_hash FROM cliente WHERE id = ? AND tipo_pessoa = 'PF')";

// "Vencido" é calculado na hora (o 24 h acaba sozinho, sem precisar de tarefa rodando).
function statusDoApp(linha) {
  if (linha.status === "CANCELADO") return "CANCELED";
  if (Number(linha.vencido)) return "EXPIRED";
  return { ATIVO: "ACTIVE", BLOQUEADO: "BLOCKED", CADASTRADO: "REGISTERED" }[linha.status];
}

const usavel = (linha) => linha.status !== "CANCELADO" && !Number(linha.vencido);

// ------------------------------------------------------------ limite calculado pelo banco

// Limite que o banco dá AGORA para este cliente, com a conta passo a passo.
// Usa o mesmo retrato da conta do empréstimo (credito.perfilDoCliente): nada vem do app.
async function analisar(clienteId) {
  const perfil = await credito.perfilDoCliente(clienteId);
  return { perfil, analise: limiteCartao.calcularLimiteCartao(perfil) };
}

// O que o app mostra sobre o limite (em reais).
function analiseParaApp(analise) {
  return {
    available: analise.disponivel,
    total: reaisApp(analise.limiteTotal),
    score: analise.score,
    scoreBand: analise.faixa,
    scoreBandName: analise.nomeFaixa,
    steps: analise.passos,
    reason: analise.motivo,
    perType: Object.fromEntries(Object.entries(analise.porTipo).map(([t, c]) => [TIPO_APP[t], reaisApp(c)])),
  };
}

// GET /api/cartoes/limite: só a análise, com a conta passo a passo.
async function limite(usuario) {
  const { analise } = await analisar(usuario.clienteId);
  return analiseParaApp(analise);
}

// ------------------------------------------------------------ leitura

// Monta um cartão para o app. "maximo" = teto do banco para a conta DONA (em centavos).
function cartaoParaApp(l, { nome, titular, papel, empresa, maximo }) {
  return {
    id: l.id,
    type: TIPO_APP[l.tipo],
    name: NOMES[l.tipo],
    last4: l.final,
    printedName: nome,
    holderName: titular || null,
    companyName: empresa || null,
    // OWNER = a conta que emitiu; HOLDER = o funcionário que usa o corporativo.
    role: papel === DONO ? "OWNER" : "HOLDER",
    // Vale o menor: o que foi escolhido ou o que o banco libera hoje para a conta dona.
    limit: reaisApp(Math.min(textoParaCentavos(l.limite), maximo)),
    chosenLimit: formatar.reais(l.limite),
    maxLimit: reaisApp(maximo),
    contactless: Boolean(l.aproximacao),
    status: statusDoApp(l),
    // O titular só desbloqueia o que ele mesmo bloqueou; a empresa desbloqueia tudo.
    canUnblock: l.status === "BLOQUEADO" && (papel === DONO || l.bloqueado_por === TITULAR),
    blockedByCompany: l.tipo === "CORPORATIVO" && l.status === "BLOQUEADO" && l.bloqueado_por === DONO,
    activatedAt: formatar.dataHora(l.ativado_em),
    expiresAt: formatar.dataHora(l.expira_em),
    createdAt: formatar.dataHora(l.criado_em),
  };
}

async function listar(usuario) {
  const [meus, deFuncionario, { perfil, analise }] = await Promise.all([
    // Cartões que esta conta emitiu. O 24 h vencido aparece (como "Expirado") por 7 dias e depois some.
    consultar(
      `SELECT ${COLUNAS} FROM cartao_emitido ce
        WHERE ce.cliente_id = ? AND ce.status <> 'CANCELADO'
          AND (ce.expira_em IS NULL OR ce.expira_em > NOW() - INTERVAL 7 DAY)
        ORDER BY ce.id DESC LIMIT 50`,
      [usuario.clienteId],
    ),
    // Cartões corporativos de OUTRAS empresas em que eu sou o funcionário (pelo índice do meu CPF).
    consultar(
      `SELECT ${COLUNAS}, e.nome_completo AS empresa_nome, e.nome_social AS empresa_social
         FROM cartao_emitido ce JOIN cliente e ON e.id = ce.cliente_id
        WHERE ce.tipo = 'CORPORATIVO' AND ce.status <> 'CANCELADO' AND ce.cliente_id <> ?
          AND ce.titular_cpf_hash IS NOT NULL AND ce.titular_cpf_hash = ${MEU_CPF_HASH}
        ORDER BY ce.id DESC LIMIT 20`,
      [usuario.clienteId, usuario.clienteId],
    ),
    analisar(usuario.clienteId),
  ]);
  const linhaCliente = perfil.linhaCliente;
  const tipoPessoa = analise.tipoPessoa;
  const minhaEmpresa = tipoPessoa === "PJ" ? linhaCliente.nome_social || linhaCliente.nome_completo : null;

  // O limite do cartão de funcionário vem da análise da EMPRESA (uma análise por empresa).
  const analisesEmpresa = new Map();
  for (const l of deFuncionario) {
    if (!analisesEmpresa.has(l.cliente_id)) {
      analisesEmpresa.set(l.cliente_id, (await analisar(l.cliente_id)).analise);
    }
  }

  // Abre os nomes de todos os cartões de uma vez (uma ida à criptografia por campo).
  const todos = [...meus, ...deFuncionario];
  const [nomes, titulares] = await Promise.all([
    internos.abrirLote("cartao_nome_impresso", todos.map((l) => l.nome_impresso_cifrado)),
    internos.abrirLote("cartao_titular_nome", todos.map((l) => l.titular_nome_cifrado)),
  ]);

  const cards = todos.map((l, i) => {
    const meu = i < meus.length;
    const analiseDona = meu ? analise : analisesEmpresa.get(l.cliente_id);
    return cartaoParaApp(l, {
      nome: nomes[i],
      titular: titulares[i],
      papel: meu ? DONO : TITULAR,
      empresa: meu ? (l.tipo === "CORPORATIVO" ? minhaEmpresa : null) : l.empresa_social || l.empresa_nome,
      maximo: analiseDona.porTipo[l.tipo] ?? 0,
    });
  });

  return {
    personType: tipoPessoa,
    companyName: minhaEmpresa,
    // Limite calculado pelo banco (com a explicação) e os tipos que esta conta pode criar.
    creditLimit: analiseParaApp(analise),
    // Ferramentas de teste ligadas (PERMITIR_DEPOSITO_TESTE): o app mostra "Simular compra" no cartão.
    devTools: config.permitirDepositoTeste,
    available: TIPOS_POR_PESSOA[tipoPessoa].map((tipo) => ({
      type: TIPO_APP[tipo], name: NOMES[tipo], maxLimit: reaisApp(analise.porTipo[tipo] ?? 0),
    })),
    cards,
  };
}

// Acha o cartão e diz QUEM está mexendo: o dono (conta que emitiu) ou o funcionário titular.
// Qualquer outro caso responde 404, igual a cartão inexistente.
async function acessar(idTexto, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Cartão não encontrado.");
  const [linha] = await consultar(
    `SELECT ${COLUNAS} FROM cartao_emitido ce
      WHERE ce.id = ?
        AND (ce.cliente_id = ?
             OR (ce.tipo = 'CORPORATIVO' AND ce.titular_cpf_hash IS NOT NULL AND ce.titular_cpf_hash = ${MEU_CPF_HASH}))`,
    [id, usuario.clienteId, usuario.clienteId],
  );
  if (!linha) throw new ErroApi(404, "Cartão não encontrado.");
  return { linha, papel: Number(linha.cliente_id) === Number(usuario.clienteId) ? DONO : TITULAR };
}

// Só a empresa (dona) faz certas coisas no cartão do funcionário.
function exigirDono(papel, oQue) {
  if (papel !== DONO) throw new ErroApi(403, `Só a empresa pode ${oQue}.`);
}

// ------------------------------------------------------------ criar

// Confere o pedido do app. "analise" é o limite calculado pelo banco (porTipo em centavos).
function lerPedido(corpo, analise) {
  const erros = {};
  const tipo = TIPO_DO_APP[corpo?.type];
  const permitidos = TIPOS_POR_PESSOA[analise.tipoPessoa];

  if (!tipo) erros.type = "Escolha o tipo de cartão.";
  else if (!permitidos.includes(tipo)) erros.type = "Cartão corporativo é só para conta empresarial (CNPJ).";

  const centavos = valorDoAppParaCentavos(corpo?.limit);
  if (tipo && permitidos.includes(tipo)) {
    const maximo = analise.porTipo[tipo] ?? 0;
    if (centavos === null || centavos <= 0) erros.limit = "Informe o limite do cartão.";
    else if (centavos > maximo) erros.limit = `O limite máximo deste cartão é ${reaisTexto(maximo)}.`;
  }

  let titular = null;
  if (tipo === "CORPORATIVO") {
    const nome = String(corpo?.holderName ?? "").trim().replace(/\s+/g, " ");
    const cpf = somenteDigitos(corpo?.holderDocument);
    if (nome.length < 3 || nome.length > 80 || !/^[\p{L} '.-]+$/u.test(nome)) {
      erros.holderName = "Informe o nome do funcionário (só letras).";
    }
    if (!cpfValido(cpf)) erros.holderDocument = "CPF do funcionário inválido.";
    titular = { nome, cpf };
  }

  if (typeof corpo?.password !== "string" || !corpo.password) erros.password = "Digite sua senha.";
  if (Object.keys(erros).length) throw erroDeValidacao(erros);
  return { tipo, centavos, titular };
}

// Sorteia um número de cartão válido (Luhn) com bytes da criptografia.
async function sortearNumero() {
  for (;;) {
    const numero = cartao.montarNumero(await internos.bytesAleatorios());
    if (numero) return numero;
  }
}

async function criar(corpo, usuario) {
  const { perfil, analise } = await analisar(usuario.clienteId);
  const linhaCliente = perfil.linhaCliente;
  const tipoPessoa = analise.tipoPessoa;
  if (!analise.disponivel) throw new ErroApi(400, analise.motivo);
  const pedido = lerPedido(corpo, analise);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const [{ total }] = await consultar(
    `SELECT COUNT(*) AS total FROM cartao_emitido
      WHERE cliente_id = ? AND status <> 'CANCELADO' AND (expira_em IS NULL OR expira_em > NOW())`,
    [usuario.clienteId],
  );
  if (Number(total) >= MAXIMO_CARTOES[tipoPessoa]) {
    throw new ErroApi(400, `Você já tem ${MAXIMO_CARTOES[tipoPessoa]} cartões. Cancele um para criar outro.`);
  }

  const conta = await contas.contaPrincipal(usuario.clienteId);
  const nomeNoCartao = cartao.nomeImpresso(
    pedido.titular ? pedido.titular.nome : linhaCliente.nome_social || linhaCliente.nome_completo,
  );
  const validade = cartao.validade(hoje(), pedido.tipo === "VIRTUAL_24H" ? 1 : 5);

  // Índice cego do CPF do funcionário: o mesmo índice do cadastro de clientes (campo "cpf"),
  // para o cartão aparecer no app dele quando ele entrar com esse CPF.
  const cpfHash = pedido.titular ? (await internos.indices({ cpf: pedido.titular.cpf })).cpf : null;

  // Número repetido é quase impossível, mas se acontecer o índice único avisa e sorteia de novo.
  for (let tentativa = 0; tentativa < 5; tentativa += 1) {
    const numero = await sortearNumero();
    const campos = { cartao_numero: numero, cartao_validade: validade, cartao_nome_impresso: nomeNoCartao };
    if (pedido.titular) {
      campos.cartao_titular_nome = pedido.titular.nome;
      campos.cartao_titular_cpf = pedido.titular.cpf;
    }
    const { cifrados, indices } = await internos.proteger(campos, ["cartao_numero"]);
    const corporativo = pedido.tipo === "CORPORATIVO";

    try {
      const resultado = await consultar(
        `INSERT INTO cartao_emitido (conta_id, cliente_id, tipo, numero_cifrado, numero_indice, final, validade_cifrada,
                             nome_impresso_cifrado, titular_nome_cifrado, titular_cpf_cifrado, titular_cpf_hash,
                             limite, status, ativado_em, expira_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${corporativo ? "NULL" : "NOW()"},
                 ${pedido.tipo === "VIRTUAL_24H" ? "DATE_ADD(NOW(), INTERVAL 24 HOUR)" : "NULL"})`,
        [conta.id, usuario.clienteId, pedido.tipo, cifrados.cartao_numero, indices.cartao_numero, numero.slice(-4),
          cifrados.cartao_validade, cifrados.cartao_nome_impresso, cifrados.cartao_titular_nome ?? null,
          cifrados.cartao_titular_cpf ?? null, cpfHash, centavosParaTexto(pedido.centavos),
          corporativo ? "CADASTRADO" : "ATIVO"],
      );
      await auditoria.registrar({ acao: "CARTAO_CRIAR", entidade: "cartao", entidadeId: resultado.insertId, resultado: "SUCESSO", usuario });
      // Guarda a análise que liberou o cartão (histórico que ninguém apaga: o usuário do banco só insere).
      await consultar(
        `INSERT INTO analise_credito (cliente_id, score, classificacao_risco, limite_sugerido, status, motivo, versao_algoritmo)
         VALUES (?, ?, ?, ?, 'APROVADA', ?, ?)`,
        [usuario.clienteId, analise.score, analise.faixa, centavosParaTexto(analise.limiteTotal),
          `${NOMES[pedido.tipo]} final ${numero.slice(-4)}`, analise.versao],
      );
      const { cards } = await listar(usuario);
      return {
        // Não dizemos se o CPF já é cliente: isso revelaria dados de outra pessoa.
        message: corporativo
          ? "Cartão corporativo cadastrado. Ele aparece no app do funcionário quando ele entrar com esse CPF."
          : `${NOMES[pedido.tipo]} criado.`,
        card: cards.find((c) => c.id === resultado.insertId),
      };
    } catch (erro) {
      if (erro.code !== "ER_DUP_ENTRY") throw erro;
    }
  }
  throw new ErroApi(503, "Não foi possível gerar o cartão agora. Tente de novo.");
}

// ------------------------------------------------------------ ver dados completos

function exigirSenhaNoCorpo(corpo) {
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha." });
}

// Número inteiro, validade e CVV: só com a senha, e cada vez fica registrado na auditoria.
// O funcionário só vê depois de ativar o cartão.
async function dados(idTexto, corpo, usuario) {
  const { linha, papel } = await acessar(idTexto, usuario);
  exigirSenhaNoCorpo(corpo);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  if (!usavel(linha)) throw new ErroApi(400, "Este cartão não está mais valendo.");
  if (papel === TITULAR && !linha.ativado_em) throw new ErroApi(400, "Ative o cartão para ver os dados.");

  const abertos = await internos.abrir({
    cartao_numero: linha.numero_cifrado,
    cartao_validade: linha.validade_cifrada,
    cartao_nome_impresso: linha.nome_impresso_cifrado,
  });
  // CVV = HMAC(número|validade) feito pela criptografia, reduzido a 3 dígitos.
  const { cartao_cvv: hmac } = await internos.indices({ cartao_cvv: `${abertos.cartao_numero}|${abertos.cartao_validade}` });

  await auditoria.registrar({ acao: "CARTAO_VER_DADOS", entidade: "cartao", entidadeId: linha.id, resultado: "SUCESSO", usuario });
  return {
    number: cartao.formatarNumero(abertos.cartao_numero),
    expiry: abertos.cartao_validade,
    cvv: cartao.cvvDoHmac(hmac),
    printedName: abertos.cartao_nome_impresso,
  };
}

// ------------------------------------------------------------ controles

// Toda mudança passa por aqui, DEPOIS de acessar() ter conferido quem é a pessoa.
// Fica registrada na auditoria com o usuário que fez (empresa ou funcionário).
async function alterar(linha, usuario, { sql, valores, acao }) {
  await consultar(`UPDATE cartao_emitido SET ${sql} WHERE id = ? AND status <> 'CANCELADO'`, [...valores, linha.id]);
  await auditoria.registrar({ acao, entidade: "cartao", entidadeId: linha.id, resultado: "SUCESSO", usuario });
  const { cards } = await listar(usuario);
  return cards.find((c) => c.id === linha.id) || null;
}

// Funcionário ativa o cartão corporativo que a empresa cadastrou para ele (com a senha dele).
async function ativar(idTexto, corpo, usuario) {
  const { linha, papel } = await acessar(idTexto, usuario);
  if (papel !== TITULAR) throw new ErroApi(403, "Quem ativa é o funcionário, no app dele.");
  if (linha.ativado_em) throw new ErroApi(400, "Este cartão já está ativo.");
  if (!usavel(linha)) throw new ErroApi(400, "Este cartão não está mais valendo.");
  if (linha.status === "BLOQUEADO") throw new ErroApi(400, "A empresa bloqueou este cartão. Fale com ela.");
  exigirSenhaNoCorpo(corpo);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  const card = await alterar(linha, usuario, {
    sql: "status = 'ATIVO', ativado_em = NOW()", valores: [], acao: "CARTAO_ATIVAR",
  });
  return { message: "Cartão ativado. Já pode usar.", card };
}

async function definirLimite(idTexto, corpo, usuario) {
  const { linha, papel } = await acessar(idTexto, usuario);
  exigirDono(papel, "mudar o limite deste cartão");
  if (!usavel(linha)) throw new ErroApi(400, "Este cartão não está mais valendo.");
  // O teto é recalculado agora: não adianta guardar um limite antigo no app e tentar de novo.
  const { analise } = await analisar(usuario.clienteId);
  if (!analise.disponivel) throw new ErroApi(400, analise.motivo);
  const maximo = analise.porTipo[linha.tipo] ?? 0;
  const centavos = valorDoAppParaCentavos(corpo?.limit);
  if (centavos === null || centavos <= 0) throw erroDeValidacao({ limit: "Informe o novo limite." });
  if (centavos > maximo) throw erroDeValidacao({ limit: `O limite máximo deste cartão é ${reaisTexto(maximo)}.` });
  const card = await alterar(linha, usuario, { sql: "limite = ?", valores: [centavosParaTexto(centavos)], acao: "CARTAO_LIMITE" });
  return { message: "Limite atualizado.", card };
}

async function bloquear(idTexto, bloquearSim, usuario) {
  const { linha, papel } = await acessar(idTexto, usuario);
  if (!usavel(linha)) throw new ErroApi(400, "Este cartão não está mais valendo.");

  if (bloquearSim) {
    if (linha.status === "BLOQUEADO") throw new ErroApi(400, "Este cartão já está bloqueado.");
    const card = await alterar(linha, usuario, {
      sql: "status = 'BLOQUEADO', bloqueado_por = ?", valores: [papel], acao: "CARTAO_BLOQUEAR",
    });
    return { message: "Cartão bloqueado.", card };
  }

  if (linha.status !== "BLOQUEADO") throw new ErroApi(400, "Este cartão não está bloqueado.");
  // Bloqueio da empresa só a empresa tira.
  if (papel === TITULAR && linha.bloqueado_por !== TITULAR) {
    throw new ErroApi(403, "A empresa bloqueou este cartão. Só ela pode desbloquear.");
  }
  // Volta ao estado de antes: ativo se já foi ativado; senão, "aguardando ativação".
  const novo = linha.ativado_em ? "ATIVO" : "CADASTRADO";
  const card = await alterar(linha, usuario, {
    sql: "status = ?, bloqueado_por = NULL", valores: [novo], acao: "CARTAO_DESBLOQUEAR",
  });
  return { message: "Cartão desbloqueado.", card };
}

async function aproximacao(idTexto, corpo, usuario) {
  const { linha } = await acessar(idTexto, usuario);
  if (!usavel(linha)) throw new ErroApi(400, "Este cartão não está mais valendo.");
  if (typeof corpo?.enabled !== "boolean") throw erroDeValidacao({ enabled: "Informe ligar ou desligar." });
  const card = await alterar(linha, usuario, {
    sql: "aproximacao = ?", valores: [corpo.enabled ? 1 : 0], acao: "CARTAO_APROXIMACAO",
  });
  return { message: corpo.enabled ? "Pagamento por aproximação ligado." : "Pagamento por aproximação desligado.", card };
}

async function cancelar(idTexto, corpo, usuario) {
  const { linha, papel } = await acessar(idTexto, usuario);
  exigirDono(papel, "cancelar este cartão");
  if (linha.status === "CANCELADO") throw new ErroApi(400, "Este cartão já foi cancelado.");
  exigirSenhaNoCorpo(corpo);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  await alterar(linha, usuario, { sql: "status = 'CANCELADO'", valores: [], acao: "CARTAO_CANCELAR" });
  return { message: "Cartão cancelado." };
}

// ------------------------------------------------------------ manutenção

// Corporativos cadastrados antes da migração 012 não têm o índice do CPF do funcionário.
// Roda quando os módulos sobem: abre o CPF (criptografia), gera o índice e grava. Sem a 012, não faz nada.
async function garantirIndiceDoTitular() {
  let linhas;
  try {
    linhas = await consultar(
      `SELECT id, titular_cpf_cifrado FROM cartao_emitido
        WHERE tipo = 'CORPORATIVO' AND titular_cpf_hash IS NULL AND titular_cpf_cifrado IS NOT NULL LIMIT 500`,
    );
  } catch (erro) {
    if (["ER_BAD_FIELD_ERROR", "ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR"].includes(erro.code)) return 0;
    throw erro;
  }
  if (!linhas.length) return 0;
  const cpfs = await internos.abrirLote("cartao_titular_cpf", linhas.map((l) => l.titular_cpf_cifrado));
  for (let i = 0; i < linhas.length; i += 1) {
    const { cpf } = await internos.indices({ cpf: cpfs[i] });
    await consultar("UPDATE cartao_emitido SET titular_cpf_hash = ? WHERE id = ? AND titular_cpf_hash IS NULL", [cpf, linhas[i].id]);
  }
  return linhas.length;
}

module.exports = {
  listar, criar, dados, ativar, definirLimite, bloquear, aproximacao, cancelar, limite, lerPedido,
  garantirIndiceDoTitular, TIPOS_POR_PESSOA,
  // Usados pela fatura (servicos/faturas.js): quem pode usar o cartão e quanto o banco libera.
  acessar, analisar, usavel, NOMES,
};
