// Regras do Pix: chaves (listar, cadastrar, excluir), consulta do destinatário e envio.
//
// Segurança:
//   - As chaves ficam cifradas (AES-256-GCM) e são buscadas pelo índice cego (HMAC),
//     ambos feitos pelo serviço de criptografia.
//   - O envio confere a senha no serviço de autenticação (com bloqueio por tentativas).
//   - O dinheiro sai e entra numa transação só, com as duas contas travadas (FOR UPDATE):
//     dois Pix ao mesmo tempo não conseguem gastar o mesmo saldo.
//   - Um Pix por cliente de cada vez: clique duplo não envia duas vezes.
//   - Tudo vai para a auditoria, inclusive as falhas.

"use strict";

const { consultar, transacao } = require("../db");
const { config } = require("../config");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const { centavosParaTexto, centavosParaReais } = require("../utils/dinheiro");
const formatar = require("../utils/formatadores");
const validar = require("../validacoes/pix");
const internos = require("./internos");
const auditoria = require("./auditoria");
const clientes = require("./clientes");
const contas = require("./contas");
const movimentacao = require("./movimentacao");

// ------------------------------------------------------------ chaves

async function listarChaves(clienteId) {
  const linhas = await consultar(
    `SELECT id, tipo_chave, chave_cifrada, status, criada_em
       FROM chave_pix
      WHERE cliente_id = ? AND status = 'ATIVA'
      ORDER BY criada_em, id`,
    [clienteId],
  );
  if (!linhas.length) return [];
  // Decifra cada chave no serviço de criptografia (no máximo 5 por conta, em paralelo).
  const abertas = await Promise.all(linhas.map((linha) => internos.abrir({ chave_pix: linha.chave_cifrada })));
  return linhas.map((linha, i) => formatar.chavePix(linha, abertas[i].chave_pix));
}

// UUID versão 4 a partir de bytes aleatórios (formato exigido para a chave aleatória).
function uuidDe(bytes) {
  const b = Buffer.from(bytes.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = b.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// O valor da chave vem do cadastro do cliente: ninguém cadastra CPF, CNPJ, e-mail ou telefone de outra pessoa.
// A opção "documento" segue o tipo de conta: CPF na conta pessoal, CNPJ na empresarial
// (assim a tela não precisa saber o tipo de conta: quem escolhe "CPF" numa empresa ganha o CNPJ).
async function valorDaNovaChave(tipoPedido, linhaCliente) {
  const empresa = linhaCliente.tipo_pessoa === "PJ";
  let tipo = tipoPedido;
  if (tipo === "CPF" && empresa) tipo = "CNPJ";
  if (tipo === "CNPJ" && !empresa) throw new ErroApi(400, "Chave CNPJ é só para conta empresarial. Use a chave CPF.");

  if (tipo === "ALEATORIA") return { tipo, valor: uuidDe(await internos.bytesAleatorios()) };
  const abertos = await clientes.dadosAbertos(linhaCliente);
  if (tipo === "CPF") return { tipo, valor: validar.somenteDigitos(abertos.cpf) };
  if (tipo === "CNPJ") return { tipo, valor: validar.normalizarCnpj(abertos.cnpj) };
  if (tipo === "EMAIL") return { tipo, valor: String(abertos.email || "").trim().toLowerCase() };
  const telefone = validar.telefoneParaChave(abertos.telefone);
  if (!telefone) throw new ErroApi(400, "Seu cadastro não tem um telefone válido para usar como chave.");
  return { tipo, valor: telefone };
}

async function cadastrarChave(corpo, usuario) {
  const { tipo: tipoPedido, erros } = validar.validarCadastroDeChave(corpo);
  if (erros) throw erroDeValidacao(erros);

  const conta = await contas.contaPrincipal(usuario.clienteId);
  const linhaCliente = await clientes.buscarLinha(usuario.clienteId);
  const { tipo, valor } = await valorDaNovaChave(tipoPedido, linhaCliente);
  if (!valor) throw new ErroApi(400, "Não encontramos esse dado no seu cadastro.");
  // Banco Central: até 5 chaves por conta de pessoa e até 20 por conta de empresa.
  const maximoChaves = linhaCliente.tipo_pessoa === "PJ" ? config.pix.maximoChavesEmpresa : config.pix.maximoChaves;

  const { cifrados, indices } = await internos.proteger({ chave_pix: valor }, ["chave_pix"]);

  try {
    const id = await transacao(async (sql) => {
      // Trava a conta para contar as chaves sem corrida (dois cadastros ao mesmo tempo).
      await sql("SELECT id FROM conta WHERE id = ? FOR UPDATE", [conta.id]);
      const [{ total }] = await sql(
        "SELECT COUNT(*) AS total FROM chave_pix WHERE conta_id = ? AND status = 'ATIVA'",
        [conta.id],
      );
      if (Number(total) >= maximoChaves) {
        throw new ErroApi(400, `Esta conta pode ter no máximo ${maximoChaves} chaves Pix.`);
      }
      if (tipo !== "ALEATORIA") {
        const iguais = await sql(
          "SELECT id FROM chave_pix WHERE cliente_id = ? AND tipo_chave = ? AND status = 'ATIVA'",
          [usuario.clienteId, tipo],
        );
        if (iguais.length) throw new ErroApi(409, "Você já tem uma chave Pix desse tipo.");
      }
      const resultado = await sql(
        `INSERT INTO chave_pix (cliente_id, conta_id, tipo_chave, chave_hash, chave_cifrada)
         VALUES (?, ?, ?, ?, ?)`,
        [usuario.clienteId, conta.id, tipo, indices.chave_pix, cifrados.chave_pix],
      );
      await auditoria.registrar(
        { acao: "PIX_CHAVE_CADASTRO", entidade: "chave_pix", entidadeId: resultado.insertId, resultado: "SUCESSO", usuario },
        sql,
      );
      return resultado.insertId;
    });
    return { message: "Chave Pix cadastrada com sucesso.", chave: { id: Number(id), keyType: tipo, key: valor, status: "ATIVA" } };
  } catch (erro) {
    // UNIQUE do índice: a mesma chave já está cadastrada (por você ou por outra pessoa).
    if (erro.code === "ER_DUP_ENTRY") {
      await auditoria.registrarSemFalhar({ acao: "PIX_CHAVE_CADASTRO", entidade: "chave_pix", resultado: "FALHA", usuario });
      throw new ErroApi(409, "Essa chave Pix já está cadastrada.");
    }
    throw erro;
  }
}

// Excluir = desativar (o histórico não se apaga). O índice cego da chave é trocado por outro
// que nunca bate com chave nenhuma: assim a mesma chave pode ser cadastrada de novo depois.
async function excluirChave(idTexto, usuario) {
  if (!/^\d{1,18}$/.test(String(idTexto)) || Number(idTexto) <= 0) throw new ErroApi(404, "Chave Pix não encontrada.");
  const id = Number(idTexto);
  const { chave_pix_removida: indiceLivre } = await internos.indices({ chave_pix_removida: String(id) });

  const resultado = await consultar(
    `UPDATE chave_pix SET status = 'INATIVA', chave_hash = ?
      WHERE id = ? AND cliente_id = ? AND status = 'ATIVA'`,
    [indiceLivre, id, usuario.clienteId],
  );
  if (!resultado.affectedRows) throw new ErroApi(404, "Chave Pix não encontrada.");
  await auditoria.registrar({ acao: "PIX_CHAVE_EXCLUSAO", entidade: "chave_pix", entidadeId: id, resultado: "SUCESSO", usuario });
  return { message: "Chave Pix excluída." };
}

// ------------------------------------------------------------ destinatário

// Procura a chave digitada (em todas as formas possíveis) entre as chaves ativas.
async function localizarDestino(chaveDigitada) {
  const candidatas = validar.candidatasDeChave(chaveDigitada);
  if (!candidatas.length) return null;
  const indices = await Promise.all(candidatas.map((valor) => internos.indices({ chave_pix: valor })));
  const porIndice = new Map(indices.map((resultado, i) => [resultado.chave_pix, candidatas[i]]));

  const linhas = await consultar(
    `SELECT cp.id AS chave_id, cp.tipo_chave, cp.chave_hash, c.id AS conta_id, c.numero_conta, c.digito,
            c.status AS conta_status, a.codigo_agencia, b.codigo_banco,
            cl.id AS cliente_id, cl.nome_completo, cl.nome_social, cl.status AS cliente_status
       FROM chave_pix cp
       JOIN conta c ON c.id = cp.conta_id
       JOIN agencia a ON a.id = c.agencia_id
       JOIN banco b ON b.id = a.banco_id
       JOIN cliente cl ON cl.id = cp.cliente_id
      WHERE cp.chave_hash IN (?) AND cp.status = 'ATIVA'
      LIMIT 1`,
    [[...porIndice.keys()]],
  );
  if (!linhas.length) return null;
  const linha = linhas[0];
  return { ...linha, chaveNormalizada: porIndice.get(linha.chave_hash) };
}

function destinatarioParaApp(destino) {
  return {
    name: destino.nome_social || destino.nome_completo,
    bankCode: destino.codigo_banco,
    agency: destino.codigo_agencia,
    accountNumber: formatar.mascararConta(destino.numero_conta),
    accountDigit: destino.digito,
    keyType: destino.tipo_chave,
  };
}

async function consultarChave(corpo, usuario) {
  const { chave, erros } = validar.validarConsulta(corpo);
  if (erros) throw erroDeValidacao(erros);

  const destino = await localizarDestino(chave);
  if (!destino || destino.conta_status !== "ATIVA" || destino.cliente_status !== "ATIVO") {
    await auditoria.registrarSemFalhar({ acao: "PIX_CONSULTA_CHAVE", entidade: "chave_pix", resultado: "FALHA", usuario });
    throw new ErroApi(404, "Chave Pix não encontrada. Confira o que foi digitado.");
  }
  const origem = await contas.contaPrincipal(usuario.clienteId);
  if (Number(destino.conta_id) === Number(origem.id)) {
    throw new ErroApi(400, "Essa chave é da sua própria conta. Informe a chave de outra pessoa.");
  }
  return { recipient: destinatarioParaApp(destino) };
}

// ------------------------------------------------------------ envio

const emAndamento = new Set(); // clientes com um Pix sendo processado agora

// Identificador fim a fim no formato do Banco Central (32 caracteres):
// "E" + ISPB do banco (8 dígitos) + data e hora UTC (AAAAMMDDHHmm) + 11 caracteres aleatórios.
function gerarEndToEnd(bytes, codigoBanco) {
  const ispb = String(codigoBanco).replace(/\D/g, "").padStart(8, "0").slice(-8);
  const agora = new Date().toISOString().replace(/\D/g, "").slice(0, 12);
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let sufixo = "";
  for (let i = 0; i < 11; i++) sufixo += alfabeto[bytes[16 + i] % alfabeto.length];
  return `E${ispb}${agora}${sufixo}`;
}

async function enviar(corpo, usuario) {
  const { erros, chave, centavos, descricao, senha } = validar.validarEnvio(corpo);
  if (Object.keys(erros).length) throw erroDeValidacao(erros);
  if (centavos > config.pix.valorMaximoCentavos) {
    const maximo = centavosParaReais(config.pix.valorMaximoCentavos).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    throw new ErroApi(400, `O valor máximo por Pix é ${maximo}.`);
  }

  if (emAndamento.has(usuario.clienteId)) {
    throw new ErroApi(409, "Já existe um Pix seu sendo processado. Aguarde a confirmação.");
  }
  emAndamento.add(usuario.clienteId);
  try {
    return await processarEnvio({ chave, centavos, descricao, senha }, usuario);
  } finally {
    emAndamento.delete(usuario.clienteId);
  }
}

async function processarEnvio({ chave, centavos, descricao, senha }, usuario) {
  const falhar = async (erro) => {
    await auditoria.registrarSemFalhar({ acao: "PIX_ENVIO", entidade: "pix", resultado: "FALHA", usuario });
    throw erro;
  };

  const destino = await localizarDestino(chave);
  if (!destino || destino.conta_status !== "ATIVA" || destino.cliente_status !== "ATIVO") {
    return falhar(new ErroApi(404, "Chave Pix não encontrada. Confira o que foi digitado."));
  }
  const origem = await contas.contaPrincipal(usuario.clienteId);
  if (Number(destino.conta_id) === Number(origem.id)) {
    return falhar(new ErroApi(400, "Essa chave é da sua própria conta. Informe a chave de outra pessoa."));
  }

  // Senha antes de mexer em qualquer saldo.
  try {
    await internos.confirmarSenha(usuario.usuarioId, senha);
  } catch (erro) {
    return falhar(erro);
  }

  // Preparado fora da transação (chamadas de rede): chave cifrada, identificador e nomes.
  const [{ cifrados }, bytes, remetente] = await Promise.all([
    internos.proteger({ chave_pix: destino.chaveNormalizada }),
    internos.bytesAleatorios(),
    clientes.buscarLinha(usuario.clienteId),
  ]);
  const endToEnd = gerarEndToEnd(bytes, origem.codigo_banco);
  const nomeDestino = destino.nome_social || destino.nome_completo;
  const nomeOrigem = remetente.nome_social || remetente.nome_completo;
  const comDescricao = (texto) => (descricao ? `${texto} - ${descricao}` : texto);
  // Descrições cifradas: a do extrato de quem envia, a de quem recebe e a do próprio Pix.
  const [[descDebito, descCredito], descricaoPix] = await Promise.all([
    movimentacao.cifrarDescricoes([comDescricao(`Pix enviado para ${nomeDestino}`), comDescricao(`Pix recebido de ${nomeOrigem}`)]),
    descricao ? internos.protegerLote("pix_descricao", [descricao]).then((l) => l[0]) : Promise.resolve(null),
  ]);

  const resultado = await transacao(async (sql) => {
    const travadas = await movimentacao.travarContas(sql, [origem.id, destino.conta_id]);
    const contaOrigem = travadas[Number(origem.id)];
    const contaDestino = travadas[Number(destino.conta_id)];

    const debitoId = await movimentacao.lancar(sql, contaOrigem, {
      sentido: -1, centavos, tipo: "PIX_ENVIADO", descricaoCifrada: descDebito, identificador: `${endToEnd}-D`,
    });
    const creditoId = await movimentacao.lancar(sql, contaDestino, {
      sentido: +1, centavos, tipo: "PIX_RECEBIDO", descricaoCifrada: descCredito, identificador: `${endToEnd}-C`,
    });
    const pix = await sql(
      `INSERT INTO pix (conta_origem_id, conta_destino_id, chave_destino_cifrada, valor, descricao_cifrada,
                        end_to_end_id, status, transacao_origem_id, transacao_destino_id)
       VALUES (?, ?, ?, ?, ?, ?, 'CONCLUIDO', ?, ?)`,
      [contaOrigem.id, contaDestino.id, cifrados.chave_pix, centavosParaTexto(centavos), descricaoPix,
        endToEnd, debitoId, creditoId],
    );
    await auditoria.registrar(
      { acao: "PIX_ENVIO", entidade: "pix", entidadeId: pix.insertId, resultado: "SUCESSO", usuario },
      sql,
    );
    const [{ data_hora: dataHora }] = await sql("SELECT data_hora FROM pix WHERE id = ?", [pix.insertId]);
    return { pixId: pix.insertId, dataHora, novoOrigem: contaOrigem.saldo };
  }).catch((erro) => falhar(erro.message === "Saldo insuficiente." ? new ErroApi(400, "Saldo insuficiente para este Pix.") : erro));

  return {
    message: "Pix enviado com sucesso.",
    pix: {
      id: Number(resultado.pixId),
      amount: centavosParaReais(centavos),
      description: descricao || null,
      status: "CONCLUIDO",
      endToEndId: endToEnd,
      dateTime: formatar.dataHora(resultado.dataHora),
      balanceAfter: centavosParaReais(resultado.novoOrigem),
      recipient: destinatarioParaApp(destino),
    },
  };
}

module.exports = {
  listarChaves, cadastrarChave, excluirChave, consultarChave, enviar, gerarEndToEnd, uuidDe, localizarDestino,
};
