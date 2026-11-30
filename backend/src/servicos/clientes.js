// Regras de clientes: dados do cliente logado, com CPF, e-mail e telefone decifrados
// só no momento de responder ao próprio cliente.

"use strict";

const { consultar } = require("../db");
const formatar = require("../utils/formatadores");
const { ErroApi } = require("../utils/erros");
const internos = require("./internos");
const contas = require("./contas");

async function buscarLinha(clienteId) {
  const linhas = await consultar(
    `SELECT id, tipo_pessoa, nome_completo, nome_social, data_nascimento, status, data_cadastro, ultimo_acesso,
            cpf_cifrado, cnpj_cifrado, email_cifrado, telefone_cifrado
       FROM cliente WHERE id = ?`,
    [clienteId],
  );
  if (!linhas.length) throw new ErroApi(404, "Cliente não encontrado.");
  return linhas[0];
}

// Dados abertos (decifrados) do cliente. Usado também para criar chaves Pix de CPF, e-mail e telefone.
async function dadosAbertos(linha) {
  const cifrados = {};
  if (linha.cpf_cifrado) cifrados.cpf = linha.cpf_cifrado; // conta pessoal (PF)
  if (linha.cnpj_cifrado) cifrados.cnpj = linha.cnpj_cifrado; // conta empresarial (PJ)
  if (linha.email_cifrado) cifrados.email = linha.email_cifrado;
  if (linha.telefone_cifrado) cifrados.telefone = linha.telefone_cifrado;
  return Object.keys(cifrados).length ? internos.abrir(cifrados) : {};
}

// GET /api/clientes/me: o que a tela inicial precisa (cliente + contas com saldo).
async function eu(clienteId) {
  const linha = await buscarLinha(clienteId);
  const [abertos, listaContas] = await Promise.all([dadosAbertos(linha), contas.contasDoCliente(clienteId)]);
  return { cliente: formatar.cliente(linha, abertos), contas: listaContas };
}

module.exports = { eu, buscarLinha, dadosAbertos };
