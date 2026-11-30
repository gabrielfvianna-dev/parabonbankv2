// Boleto no padrão FEBRABAN: código de barras (44 dígitos) e linha digitável (47 dígitos).
//
// Código de barras:
//   1-3  banco (999 = Parabon Bank)      4  moeda (9 = real)      5  dígito verificador geral (módulo 11)
//   6-9  fator de vencimento             10-19  valor em centavos (10 dígitos)
//   20-44  campo livre (25 dígitos: o "nosso número" do boleto, sorteado pela criptografia)
//
// Linha digitável (o que a pessoa digita ou cola no app), em 5 campos:
//   campo 1: banco + moeda + campo livre[0..5)   + DV (módulo 10)
//   campo 2: campo livre[5..15)                  + DV (módulo 10)
//   campo 3: campo livre[15..25)                 + DV (módulo 10)
//   campo 4: DV geral do código de barras
//   campo 5: fator de vencimento + valor
// Os dígitos verificadores pegam erro de digitação antes de consultar o banco.
//
// Fator de vencimento: dias desde 07/10/1997. Ele chegou a 9999 em 21/02/2025 e recomeçou
// em 1000 no dia 22/02/2025 (regra da FEBRABAN).

"use strict";

const BANCO = "999";
const MOEDA = "9";
const BASE_NOVA = Date.UTC(2025, 1, 22); // 22/02/2025 = fator 1000
const UM_DIA = 24 * 60 * 60 * 1000;

const somenteDigitos = (texto) => String(texto ?? "").replace(/\D/g, "");

// Módulo 10: pesos 2,1,2,1... da direita para a esquerda; produto com 2 dígitos soma os dígitos.
function modulo10(numero) {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    let produto = Number(numero[i]) * peso;
    if (produto > 9) produto = Math.floor(produto / 10) + (produto % 10);
    soma += produto;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

// Módulo 11 do código de barras: pesos 2..9 da direita para a esquerda; 0, 10 e 11 viram 1.
function modulo11(numero) {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    soma += Number(numero[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

// "AAAA-MM-DD" -> fator de 4 dígitos.
function fatorDeVencimento(dataIso) {
  const [ano, mes, dia] = dataIso.split("-").map(Number);
  const dias = Math.round((Date.UTC(ano, mes - 1, dia) - BASE_NOVA) / UM_DIA);
  if (dias < 0 || dias > 8999) throw new Error("Vencimento fora do intervalo do boleto.");
  return String(1000 + dias);
}

function dataDoFator(fator) {
  const data = new Date(BASE_NOVA + (Number(fator) - 1000) * UM_DIA);
  return data.toISOString().slice(0, 10);
}

// Monta o código de barras e a linha digitável. campoLivre: 25 dígitos.
function gerar({ centavos, vencimentoIso, campoLivre }) {
  if (!/^\d{25}$/.test(campoLivre)) throw new Error("Campo livre deve ter 25 dígitos.");
  if (!Number.isInteger(centavos) || centavos <= 0 || centavos > 9999999999) throw new Error("Valor inválido.");
  const fator = fatorDeVencimento(vencimentoIso);
  const valor = String(centavos).padStart(10, "0");
  const semDv = `${BANCO}${MOEDA}${fator}${valor}${campoLivre}`; // 43 dígitos
  const dvGeral = modulo11(semDv);
  const codigoBarras = `${BANCO}${MOEDA}${dvGeral}${fator}${valor}${campoLivre}`;

  const campo1 = `${BANCO}${MOEDA}${campoLivre.slice(0, 5)}`;
  const campo2 = campoLivre.slice(5, 15);
  const campo3 = campoLivre.slice(15, 25);
  const linhaDigitavel =
    `${campo1}${modulo10(campo1)}${campo2}${modulo10(campo2)}${campo3}${modulo10(campo3)}` +
    `${dvGeral}${fator}${valor}`;
  return { codigoBarras, linhaDigitavel };
}

// Lê o que a pessoa digitou (linha digitável de 47 ou código de barras de 44, com ou sem pontos)
// e devolve o código de barras, ou { erro } se os dígitos verificadores não baterem.
function lerCodigo(texto) {
  const digitos = somenteDigitos(texto);
  let codigoBarras;
  if (digitos.length === 47) {
    const campos = [digitos.slice(0, 9), digitos.slice(10, 20), digitos.slice(21, 31)];
    const dvs = [digitos[9], digitos[20], digitos[31]];
    if (campos.some((campo, i) => String(modulo10(campo)) !== dvs[i])) {
      return { erro: "Código do boleto com erro de digitação. Confira os números." };
    }
    codigoBarras = `${digitos.slice(0, 4)}${digitos[32]}${digitos.slice(33, 47)}${digitos.slice(4, 9)}${digitos.slice(10, 20)}${digitos.slice(21, 31)}`;
  } else if (digitos.length === 44) {
    codigoBarras = digitos;
  } else {
    return { erro: "O código do boleto tem 47 números (ou 44, se for o código de barras)." };
  }
  const semDv = codigoBarras.slice(0, 4) + codigoBarras.slice(5);
  if (String(modulo11(semDv)) !== codigoBarras[4]) {
    return { erro: "Código do boleto com erro de digitação. Confira os números." };
  }
  if (codigoBarras.slice(0, 3) !== BANCO) return { erro: "Este boleto não é do Parabon Bank." };
  return {
    codigoBarras,
    centavos: Number(codigoBarras.slice(9, 19)),
    vencimentoIso: dataDoFator(codigoBarras.slice(5, 9)),
  };
}

// 47 dígitos -> "99999.99999 99999.999999 99999.999999 9 99999999999999" (como no papel).
function formatarLinha(linha) {
  const l = somenteDigitos(linha);
  if (l.length !== 47) return l;
  return `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} ${l.slice(21, 26)}.${l.slice(26, 32)} ${l[32]} ${l.slice(33)}`;
}

// Código curto mostrado no app ("BOL" + 17 letras/números), a partir de bytes aleatórios da criptografia.
function gerarCodigo(bytes) {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0/O e 1/I, que confundem
  let codigo = "BOL";
  for (let i = 0; i < 17; i++) codigo += alfabeto[bytes[i] % alfabeto.length];
  return codigo;
}

// 25 dígitos do "nosso número" (campo livre), a partir de bytes aleatórios da criptografia.
const campoLivre = (bytes) => Array.from(bytes.subarray(0, 25), (b) => String(b % 10)).join("");

module.exports = {
  modulo10, modulo11, fatorDeVencimento, dataDoFator, gerar, lerCodigo, formatarLinha, gerarCodigo, campoLivre, BANCO,
};
