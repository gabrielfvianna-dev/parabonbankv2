// Converte as linhas do banco para o JSON que o app espera.
// Os nomes dos campos são os mesmos que as telas já usam (dashboard.js e pix.js).

"use strict";

const { centavosParaReais, textoParaCentavos } = require("./dinheiro");

// "2026-11-29 10:30:00" -> "2026-11-29T10:30:00" (o app entende esse formato).
const dataHora = (texto) => (texto ? String(texto).replace(" ", "T") : null);

// "1990-05-10" -> "10-05-1990" (mesmo formato do cadastro).
const data = (texto) => {
  if (!texto) return null;
  const [ano, mes, dia] = String(texto).slice(0, 10).split("-");
  return `${dia}-${mes}-${ano}`;
};

const reais = (texto) => (texto === null || texto === undefined ? null : centavosParaReais(textoParaCentavos(texto)));

function cliente(linha, abertos) {
  return {
    id: Number(linha.id),
    // PF = conta pessoal (CPF); PJ = conta empresarial (CNPJ, nome = razão social, social = fantasia).
    personType: linha.tipo_pessoa || "PF",
    fullName: linha.nome_completo,
    socialName: linha.nome_social,
    cpf: abertos.cpf ?? null,
    cnpj: abertos.cnpj ?? null,
    birthDate: data(linha.data_nascimento),
    email: abertos.email ?? null,
    phone: abertos.telefone ?? null,
    status: linha.status,
    createdAt: dataHora(linha.data_cadastro),
    lastAccessAt: dataHora(linha.ultimo_acesso),
  };
}

function conta(linha) {
  return {
    id: Number(linha.id),
    bankCode: linha.codigo_banco,
    agency: linha.codigo_agencia,
    agencyDigit: linha.digito_agencia,
    accountNumber: linha.numero_conta,
    accountDigit: linha.digito,
    accountType: linha.tipo_conta,
    balance: reais(linha.saldo),
    overdraftLimit: reais(linha.limite_cheque_especial),
    status: linha.status,
    holderType: linha.tipo_titular,
    openedAt: dataHora(linha.data_abertura),
  };
}

function transacao(linha) {
  return {
    id: Number(linha.id),
    type: linha.tipo,
    amount: reais(linha.valor),
    description: linha.descricao,
    dateTime: dataHora(linha.data_hora),
    balanceBefore: reais(linha.saldo_anterior),
    balanceAfter: reais(linha.saldo_posterior),
    status: linha.status,
    identifier: linha.identificador,
  };
}

function chavePix(linha, valorAberto) {
  return {
    id: Number(linha.id),
    keyType: linha.tipo_chave,
    key: valorAberto,
    status: linha.status,
    createdAt: dataHora(linha.criada_em),
  };
}

// Esconde o meio do número da conta: quem consulta uma chave confere o titular,
// mas não leva o número completo da conta de outra pessoa.
const mascararConta = (numero) => {
  const texto = String(numero || "");
  return texto.length <= 4 ? texto : `${"•".repeat(texto.length - 4)}${texto.slice(-4)}`;
};

module.exports = { dataHora, data, reais, cliente, conta, transacao, chavePix, mascararConta };
