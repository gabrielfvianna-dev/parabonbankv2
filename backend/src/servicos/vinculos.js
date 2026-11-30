// Conta CNPJ acoplada à conta CPF do dono: o dono VÊ a empresa e GERA RELATÓRIOS, sem operar nada.
//
// Como funciona:
//   1. A EMPRESA (logada na conta CNPJ) convida o dono pelo CPF e confirma com a senha dela.
//      O CPF vira índice cego (HMAC): não fica guardado aberto. Fica só a máscara (***.982.247-**)
//      para a empresa reconhecer o convite. Não dizemos se o CPF é cliente (privacidade de terceiros).
//   2. O DONO (logado na conta CPF dele) vê o convite, e aceita ou recusa com a senha dele.
//   3. Ativo: o dono abre a empresa em "Minhas empresas" e vê saldo, Para usar/Usado, movimentações,
//      fatura e tira relatórios (extrato em PDF e planilha). SOMENTE LEITURA: as rotas da empresa
//      só consultam; nenhuma rota de operação (Pix, pagar, cartões, empréstimo...) aceita o acesso do dono.
//   4. Qualquer um dos lados encerra quando quiser (com senha). Cada consulta do dono fica na auditoria,
//      registrada na empresa e com o usuário do dono.

"use strict";

const { consultar } = require("../db");
const { ErroApi, erroDeValidacao } = require("../utils/erros");
const formatar = require("../utils/formatadores");
const { cpfValido, somenteDigitos } = require("../validacoes/pix");
const internos = require("./internos");
const auditoria = require("./auditoria");
const clientes = require("./clientes");

const MAXIMO_DONOS = 5;
const STATUS_APP = { PENDENTE: "PENDING", ATIVO: "ACTIVE", RECUSADO: "DECLINED", ENCERRADO: "ENDED" };
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];
const MEU_CPF_HASH = "(SELECT cpf_hash FROM cliente WHERE id = ? AND tipo_pessoa = 'PF')";

const mascararCpf = (cpf) => `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
const formatarCnpj = (c) => (c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : "");

async function consultarVinculos(sql, valores) {
  try {
    return await consultar(sql, valores);
  } catch (erro) {
    if (SEM_TABELA.includes(erro.code)) throw new ErroApi(503, "Acesso do dono ainda não liberado neste servidor.");
    throw erro;
  }
}

async function tipoDoCliente(clienteId) {
  return (await clientes.buscarLinha(clienteId)).tipo_pessoa || "PF";
}

function exigirSenha(corpo) {
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha." });
}

// ------------------------------------------------------------ lado da EMPRESA (conta CNPJ)

async function convidar(corpo, usuario) {
  if ((await tipoDoCliente(usuario.clienteId)) !== "PJ") throw new ErroApi(403, "Só a conta da empresa (CNPJ) convida o dono.");
  const cpf = somenteDigitos(corpo?.cpf);
  if (!cpfValido(cpf)) throw erroDeValidacao({ cpf: "CPF inválido." });
  exigirSenha(corpo);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const { cpf: hash } = await internos.indices({ cpf });
  const [{ total }] = await consultarVinculos(
    "SELECT COUNT(*) AS total FROM vinculo_empresa WHERE empresa_cliente_id = ? AND status IN ('PENDENTE','ATIVO')",
    [usuario.clienteId],
  );
  if (Number(total) >= MAXIMO_DONOS) throw new ErroApi(400, `A empresa já tem ${MAXIMO_DONOS} donos com acesso ou convidados.`);
  const [repetido] = await consultarVinculos(
    "SELECT id FROM vinculo_empresa WHERE empresa_cliente_id = ? AND dono_cpf_hash = ? AND status IN ('PENDENTE','ATIVO')",
    [usuario.clienteId, hash],
  );
  if (repetido) throw new ErroApi(400, "Esse CPF já foi convidado.");

  const novo = await consultarVinculos(
    "INSERT INTO vinculo_empresa (empresa_cliente_id, dono_cpf_hash, dono_cpf_mascara) VALUES (?, ?, ?)",
    [usuario.clienteId, hash, mascararCpf(cpf)],
  );
  await auditoria.registrar({ acao: "EMPRESA_CONVIDAR_DONO", entidade: "vinculo_empresa", entidadeId: novo.insertId, resultado: "SUCESSO", usuario });
  // Não dizemos se o CPF é cliente: isso revelaria dados de outra pessoa.
  return { message: "Convite enviado. Ele aparece na conta CPF do dono quando ele entrar no app." };
}

async function donosDaEmpresa(usuario) {
  const linhas = await consultarVinculos(
    `SELECT v.id, v.status, v.dono_cpf_mascara, v.criado_em, v.respondido_em, v.encerrado_em, v.encerrado_por,
            d.nome_completo, d.nome_social
       FROM vinculo_empresa v LEFT JOIN cliente d ON d.id = v.dono_cliente_id
      WHERE v.empresa_cliente_id = ? ORDER BY v.id DESC LIMIT 30`,
    [usuario.clienteId],
  );
  return linhas.map((l) => ({
    id: Number(l.id),
    status: STATUS_APP[l.status],
    cpf: l.dono_cpf_mascara,
    name: l.nome_social || l.nome_completo || null,
    invitedAt: formatar.dataHora(l.criado_em),
    answeredAt: formatar.dataHora(l.respondido_em),
    endedAt: formatar.dataHora(l.encerrado_em),
    endedBy: l.encerrado_por,
  }));
}

// ------------------------------------------------------------ lado do DONO (conta CPF)

async function convitesParaMim(usuario) {
  const linhas = await consultarVinculos(
    `SELECT v.id, v.criado_em, e.nome_completo, e.nome_social
       FROM vinculo_empresa v JOIN cliente e ON e.id = v.empresa_cliente_id
      WHERE v.status = 'PENDENTE' AND v.dono_cpf_hash = ${MEU_CPF_HASH}
      ORDER BY v.id DESC LIMIT 20`,
    [usuario.clienteId],
  );
  return linhas.map((l) => ({ id: Number(l.id), company: l.nome_social || l.nome_completo, invitedAt: formatar.dataHora(l.criado_em) }));
}

async function minhasEmpresas(usuario) {
  const linhas = await consultarVinculos(
    `SELECT v.id, v.empresa_cliente_id, v.respondido_em, e.nome_completo, e.nome_social
       FROM vinculo_empresa v JOIN cliente e ON e.id = v.empresa_cliente_id
      WHERE v.status = 'ATIVO' AND v.dono_cliente_id = ? ORDER BY e.nome_completo`,
    [usuario.clienteId],
  );
  return linhas.map((l) => ({
    linkId: Number(l.id),
    companyId: Number(l.empresa_cliente_id),
    name: l.nome_social || l.nome_completo,
    since: formatar.dataHora(l.respondido_em),
  }));
}

async function responder(idTexto, aceitar, corpo, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Convite não encontrado.");
  const [v] = await consultarVinculos(
    `SELECT id FROM vinculo_empresa WHERE id = ? AND status = 'PENDENTE' AND dono_cpf_hash = ${MEU_CPF_HASH}`,
    [id, usuario.clienteId],
  );
  if (!v) throw new ErroApi(404, "Convite não encontrado.");
  exigirSenha(corpo);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  await consultarVinculos(
    "UPDATE vinculo_empresa SET status = ?, dono_cliente_id = ?, respondido_em = NOW() WHERE id = ? AND status = 'PENDENTE'",
    [aceitar ? "ATIVO" : "RECUSADO", aceitar ? usuario.clienteId : null, id],
  );
  await auditoria.registrar({ acao: aceitar ? "EMPRESA_DONO_ACEITOU" : "EMPRESA_DONO_RECUSOU", entidade: "vinculo_empresa", entidadeId: id, resultado: "SUCESSO", usuario });
  return { message: aceitar ? "Pronto! A empresa aparece em Minhas empresas (somente leitura)." : "Convite recusado." };
}

// ------------------------------------------------------------ encerrar (qualquer um dos lados)

async function encerrar(idTexto, corpo, usuario) {
  const id = Number(idTexto);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErroApi(404, "Acesso não encontrado.");
  const [v] = await consultarVinculos(
    `SELECT id, empresa_cliente_id, dono_cliente_id FROM vinculo_empresa
      WHERE id = ? AND status IN ('PENDENTE','ATIVO') AND (empresa_cliente_id = ? OR dono_cliente_id = ?)`,
    [id, usuario.clienteId, usuario.clienteId],
  );
  if (!v) throw new ErroApi(404, "Acesso não encontrado.");
  exigirSenha(corpo);
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  const lado = Number(v.empresa_cliente_id) === Number(usuario.clienteId) ? "EMPRESA" : "DONO";
  await consultarVinculos(
    "UPDATE vinculo_empresa SET status = 'ENCERRADO', encerrado_em = NOW(), encerrado_por = ? WHERE id = ?",
    [lado, id],
  );
  await auditoria.registrar({ acao: "EMPRESA_ACESSO_ENCERRADO", entidade: "vinculo_empresa", entidadeId: id, resultado: "SUCESSO", usuario });
  return { message: lado === "EMPRESA" ? "O acesso do dono foi encerrado." : "Você saiu da empresa." };
}

// ------------------------------------------------------------ visão da empresa (somente leitura)

// Confere que o dono tem acesso ATIVO à empresa e devolve um "usuário" que enxerga a empresa
// para as consultas. Ele só é usado pelas rotas de leitura de /api/empresas/:id (nunca nas operações).
async function comoEmpresa(empresaIdTexto, usuario, acao) {
  const empresaId = Number(empresaIdTexto);
  if (!Number.isSafeInteger(empresaId) || empresaId <= 0) throw new ErroApi(404, "Empresa não encontrada.");
  const [v] = await consultarVinculos(
    "SELECT id FROM vinculo_empresa WHERE empresa_cliente_id = ? AND dono_cliente_id = ? AND status = 'ATIVO'",
    [empresaId, usuario.clienteId],
  );
  if (!v) throw new ErroApi(404, "Empresa não encontrada.");
  const visao = { clienteId: empresaId, usuarioId: usuario.usuarioId, ip: usuario.ip, somenteLeitura: true, donoClienteId: usuario.clienteId };
  // A consulta fica registrada na EMPRESA, com o usuário do dono.
  await auditoria.registrar({ acao: `EMPRESA_DONO_${acao}`, entidade: "vinculo_empresa", entidadeId: v.id, resultado: "SUCESSO", usuario: visao });
  return visao;
}

// Dados da empresa para o topo da tela (nome, CNPJ, conta).
async function cabecalho(visao) {
  const linha = await clientes.buscarLinha(visao.clienteId);
  const abertos = await clientes.dadosAbertos(linha);
  return { name: linha.nome_social || linha.nome_completo, cnpj: formatarCnpj(abertos.cnpj) };
}

// Tudo o que o app precisa, num pedido só (conforme o tipo da conta).
async function painel(usuario) {
  const tipo = await tipoDoCliente(usuario.clienteId);
  if (tipo === "PJ") return { personType: "PJ", owners: await donosDaEmpresa(usuario) };
  const [convites, empresas] = await Promise.all([convitesParaMim(usuario), minhasEmpresas(usuario)]);
  return { personType: "PF", invites: convites, companies: empresas };
}

module.exports = { convidar, responder, encerrar, painel, comoEmpresa, cabecalho };
