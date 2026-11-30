// Validações e normalização de chaves Pix e do pedido de envio.
//
// Normalização (a mesma usada quando os dados antigos foram cifrados):
//   CPF        só dígitos             52998224725
//   E-mail     minúsculas             maria@exemplo.com
//   Telefone   +55 com DDD            +5511987654321
//   Aleatória  minúsculas (UUID)      3f2b...-....
// A busca é feita pelo índice cego da forma normalizada; por isso o formato precisa ser exato.

"use strict";

const { valorDoAppParaCentavos } = require("../utils/dinheiro");

// CNPJ entra para a conta empresarial (PJ). Quem escolhe "CPF" numa conta PJ ganha a chave CNPJ.
const TIPOS = ["CPF", "CNPJ", "EMAIL", "TELEFONE", "ALEATORIA"];

const somenteDigitos = (texto) => String(texto ?? "").replace(/\D/g, "");

// CNPJ sem pontuação e em maiúsculas: "12.abc.345/01de-35" -> "12ABC34501DE35".
const normalizarCnpj = (texto) => String(texto ?? "").replace(/[\s./-]/g, "").toUpperCase();

// CNPJ numérico ou alfanumérico (Receita Federal, desde julho de 2026): 12 caracteres 0-9/A-Z
// + 2 dígitos verificadores. Cada caractere vale o código ASCII menos 48 ('A' = 17).
function cnpjValido(valor) {
  const cnpj = normalizarCnpj(valor);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const valores = [...cnpj].map((c) => c.charCodeAt(0) - 48);
  const pesos = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  for (const tamanho of [12, 13]) {
    const p = pesos.slice(13 - tamanho);
    const resto = valores.slice(0, tamanho).reduce((soma, v, i) => soma + v * p[i], 0) % 11;
    const digito = resto < 2 ? 0 : 11 - resto;
    if (digito !== valores[tamanho]) return false;
  }
  return true;
}

function cpfValido(valor) {
  const cpf = somenteDigitos(valor);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  for (let posicao = 9; posicao <= 10; posicao++) {
    let soma = 0;
    for (let i = 0; i < posicao; i++) soma += Number(cpf[i]) * (posicao + 1 - i);
    const digito = ((soma * 10) % 11) % 10;
    if (digito !== Number(cpf[posicao])) return false;
  }
  return true;
}

// Telefone do cadastro (só dígitos, com DDD) -> formato da chave Pix.
function telefoneParaChave(telefone) {
  const digitos = somenteDigitos(telefone);
  if (digitos.length === 10 || digitos.length === 11) return `+55${digitos}`;
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) return `+${digitos}`;
  return null;
}

// O app manda a chave do destinatário como a pessoa digitou, sem dizer o tipo.
// Aqui saem todas as formas possíveis; a busca tenta cada uma (no máximo 5).
// Ex.: "529.982.247-25" -> CPF; "(11) 98765-4321" -> telefone; 11 dígitos podem ser os dois.
function candidatasDeChave(chaveDigitada) {
  const texto = String(chaveDigitada ?? "").trim();
  if (!texto || texto.length > 255) return [];
  const candidatas = new Set();

  if (texto.includes("@")) {
    candidatas.add(texto.toLowerCase());
  } else {
    const digitos = somenteDigitos(texto);
    if (cnpjValido(texto)) candidatas.add(normalizarCnpj(texto)); // chave de conta empresarial
    const pareceNumero = /^[\d\s().+-]+$/.test(texto);
    if (pareceNumero && cpfValido(digitos)) candidatas.add(digitos);
    if (pareceNumero) {
      const telefone = texto.startsWith("+") ? `+${digitos}` : telefoneParaChave(digitos);
      if (telefone) candidatas.add(telefone);
    }
    if (!pareceNumero) candidatas.add(texto.toLowerCase()); // aleatória
    candidatas.add(texto); // chaves antigas gravadas exatamente como digitadas
  }
  return [...candidatas].slice(0, 5);
}

function validarCadastroDeChave(corpo) {
  const tipo = String(corpo?.keyType ?? "").toUpperCase();
  if (!TIPOS.includes(tipo)) {
    return { erros: { keyType: "Escolha o tipo de chave: CPF/CNPJ, e-mail, telefone ou aleatória." } };
  }
  return { tipo };
}

function validarEnvio(corpo) {
  const erros = {};
  const chave = typeof corpo?.key === "string" ? corpo.key.trim() : "";
  if (!chave) erros.key = "Informe a chave Pix do destinatário.";
  else if (chave.length > 255) erros.key = "Chave Pix inválida.";

  const centavos = valorDoAppParaCentavos(corpo?.amount);
  if (centavos === null || centavos <= 0) erros.amount = "Informe um valor maior que zero, com até 2 casas decimais.";

  const descricao = corpo?.description === undefined || corpo?.description === null ? "" : corpo.description;
  if (typeof descricao !== "string" || descricao.length > 140) erros.description = "A descrição pode ter até 140 caracteres.";

  const senha = typeof corpo?.password === "string" ? corpo.password : "";
  if (!senha) erros.password = "Informe sua senha.";
  else if (senha.length > 128) erros.password = "Senha inválida.";

  return { erros, chave, centavos, descricao: typeof descricao === "string" ? descricao.trim() : "", senha };
}

function validarConsulta(corpo) {
  const chave = typeof corpo?.key === "string" ? corpo.key.trim() : "";
  if (!chave || chave.length > 255) return { erros: { key: "Informe uma chave Pix válida." } };
  return { chave };
}

module.exports = {
  TIPOS,
  somenteDigitos,
  normalizarCnpj,
  cnpjValido,
  cpfValido,
  telefoneParaChave,
  candidatasDeChave,
  validarCadastroDeChave,
  validarEnvio,
  validarConsulta,
};
