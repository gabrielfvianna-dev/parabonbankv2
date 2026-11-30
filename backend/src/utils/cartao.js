// Contas do cartão que não dependem de banco de dados (por isso dá para testar sozinhas).
//
// - Número: 16 dígitos = BIN do Parabon (6) + 9 dígitos sorteados + 1 dígito de Luhn.
//   O sorteio usa bytes do serviço de criptografia (nunca Math.random).
// - Luhn: o mesmo dígito verificador que toda maquininha confere.
// - CVV: 3 dígitos tirados do HMAC (número + validade) feito pela criptografia. Não fica guardado.
// - Nome impresso: maiúsculo, sem acento, até 26 letras (o tamanho que cabe no plástico).

"use strict";

const BIN_PARABON = "999300"; // faixa de teste do Parabon Bank (não é de nenhuma bandeira real)

// Dígito de Luhn para os 15 primeiros números.
function digitoLuhn(parcial) {
  let soma = 0;
  const digitos = parcial.split("").reverse();
  digitos.forEach((d, i) => {
    let n = Number(d);
    if (i % 2 === 0) { // da direita para a esquerda, dobra um sim, um não (começando pelo vizinho do dígito final)
      n *= 2;
      if (n > 9) n -= 9;
    }
    soma += n;
  });
  return String((10 - (soma % 10)) % 10);
}

const luhnValido = (numero) => /^\d{13,19}$/.test(numero) && digitoLuhn(numero.slice(0, -1)) === numero.slice(-1);

// Transforma bytes aleatórios em dígitos sem puxar para nenhum número:
// byte de 250 a 255 é descartado (senão 0 a 5 sairiam um pouco mais).
function digitosDe(bytes, quantidade) {
  let texto = "";
  for (const b of bytes) {
    if (b < 250) texto += String(b % 10);
    if (texto.length === quantidade) return texto;
  }
  return null; // poucos bytes bons: quem chamou pede mais
}

function montarNumero(bytes) {
  const meio = digitosDe(bytes, 9);
  if (!meio) return null;
  const parcial = BIN_PARABON + meio;
  return parcial + digitoLuhn(parcial);
}

// "1234567812345678" -> "1234 5678 1234 5678"
const formatarNumero = (numero) => numero.replace(/(\d{4})(?=\d)/g, "$1 ");

// Validade impressa "MM/AA", alguns anos depois de hoje.
function validade(hojeIso, anos) {
  const [ano, mes] = hojeIso.split("-");
  return `${mes}/${String((Number(ano) + anos) % 100).padStart(2, "0")}`;
}

// CVV a partir do HMAC em hexadecimal: sempre o mesmo para o mesmo cartão, impossível adivinhar sem a chave.
const cvvDoHmac = (hex) => String(Number.parseInt(hex.slice(0, 8), 16) % 1000).padStart(3, "0");

function nomeImpresso(nome) {
  const limpo = String(nome || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
  if (limpo.length <= 26) return limpo;
  // Nome grande: mantém o primeiro e o último e abrevia os do meio (JOAO P S SILVA).
  const partes = limpo.split(" ");
  const curto = [partes[0], ...partes.slice(1, -1).map((p) => p[0]), partes[partes.length - 1]].join(" ");
  return curto.slice(0, 26).trim();
}

module.exports = { BIN_PARABON, digitoLuhn, luhnValido, digitosDe, montarNumero, formatarNumero, validade, cvvDoHmac, nomeImpresso };
