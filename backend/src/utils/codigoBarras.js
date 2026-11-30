// Código de barras do boleto: Intercalado 2 de 5 (ITF), o padrão FEBRABAN para os 44 dígitos.
//
// Cada dígito vira 5 elementos, 2 largos e 3 finos. Os dígitos vão em pares:
// o primeiro do par desenha as BARRAS e o segundo desenha os ESPAÇOS entre elas.
// Início: fina, espaço fino, fina, espaço fino. Fim: larga, espaço fino, fina.
// O desenho sai em SVG (vetor), nítido no PDF e lido por leitor de código de barras.

"use strict";

// f = fino, L = largo
const PADROES = {
  0: "ffLLf", 1: "LfffL", 2: "fLffL", 3: "LLfff", 4: "ffLfL",
  5: "LfLff", 6: "fLLff", 7: "fffLL", 8: "LffLf", 9: "fLfLf",
};

const FINO = 1;
const LARGO = 3;

// Lista de larguras alternando barra/espaço, começando por barra.
function larguras(digitos) {
  if (!/^\d+$/.test(digitos) || digitos.length % 2 !== 0) throw new Error("ITF precisa de quantidade par de dígitos.");
  const lista = [FINO, FINO, FINO, FINO]; // início
  for (let i = 0; i < digitos.length; i += 2) {
    const barras = PADROES[digitos[i]];
    const espacos = PADROES[digitos[i + 1]];
    for (let k = 0; k < 5; k++) {
      lista.push(barras[k] === "L" ? LARGO : FINO, espacos[k] === "L" ? LARGO : FINO);
    }
  }
  lista.push(LARGO, FINO, FINO); // fim
  return lista;
}

// SVG do código de barras. escala = largura em pixels de uma barra fina.
function svg(digitos, { altura = 50, escala = 1 } = {}) {
  const lista = larguras(digitos);
  let x = 0;
  const retangulos = [];
  lista.forEach((largura, i) => {
    const w = largura * escala;
    if (i % 2 === 0) retangulos.push(`<rect x="${x}" y="0" width="${w}" height="${altura}"/>`);
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="${altura}" viewBox="0 0 ${x} ${altura}" fill="#000">${retangulos.join("")}</svg>`;
}

module.exports = { larguras, svg };
