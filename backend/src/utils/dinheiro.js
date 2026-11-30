// Dinheiro sempre em centavos inteiros dentro do código.
//
// Número quebrado (0.1 + 0.2 = 0.30000000000000004) não serve para saldo.
// Por isso: o que vem do banco ("123.45") e do app (123.45) vira 12345 centavos,
// a conta é feita com inteiros, e só na saída volta para reais.

"use strict";

// "123.45" (DECIMAL do MySQL) -> 12345. Aceita negativo ("-10.50").
function textoParaCentavos(texto) {
  const valor = String(texto ?? "0").trim();
  const partes = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(valor);
  if (!partes) throw new Error(`Valor em formato inesperado: ${valor}`);
  const [, sinal, reais, centavos = "0"] = partes;
  const total = Number(reais) * 100 + Number(centavos.padEnd(2, "0"));
  return sinal ? -total : total;
}

// Valor digitado no app (número ou texto, com ponto ou vírgula) -> centavos.
// Devolve null se não for um valor válido com no máximo 2 casas decimais.
function valorDoAppParaCentavos(valor) {
  if (typeof valor !== "number" && typeof valor !== "string") return null;
  const texto = String(valor).trim().replace(",", ".");
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(texto)) return null;
  const [reais, centavos = "0"] = texto.split(".");
  return Number(reais) * 100 + Number(centavos.padEnd(2, "0"));
}

// 12345 -> "123.45" (para gravar no MySQL).
function centavosParaTexto(centavos) {
  const sinal = centavos < 0 ? "-" : "";
  const absoluto = Math.abs(centavos);
  return `${sinal}${Math.floor(absoluto / 100)}.${String(absoluto % 100).padStart(2, "0")}`;
}

// 12345 -> 123.45 (para o app, que formata em R$).
const centavosParaReais = (centavos) => Number(centavosParaTexto(centavos));

module.exports = { textoParaCentavos, valorDoAppParaCentavos, centavosParaTexto, centavosParaReais };
