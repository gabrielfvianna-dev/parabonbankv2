// Chamadas aos serviços internos em Python.
//
// - Criptografia (8001): cifra, decifra e gera o índice cego das chaves Pix e dos dados do cliente.
//   Os módulos em JavaScript não implementam nenhum algoritmo de criptografia.
// - Autenticação (8002): confere a senha do cliente antes de enviar um Pix.
// Cada serviço exige sua chave interna no cabeçalho X-Chave-Interna.

"use strict";

const { config } = require("../config");
const { ErroApi, INDISPONIVEL } = require("../utils/erros");

async function postar(servico, caminho, corpo) {
  try {
    return await fetch(`${servico.url}${caminho}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chave-interna": servico.chave },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ErroApi(...INDISPONIVEL);
  }
}

async function json(resposta) {
  if (resposta.status !== 200) throw new ErroApi(...INDISPONIVEL);
  return resposta.json();
}

// ------------------------------------------------------------ criptografia

// Cifra os campos (AES-256-GCM) e, para os de "indexar", devolve também o índice cego.
async function proteger(campos, indexar = []) {
  return json(await postar(config.cripto, "/interno/dados/proteger", { campos, indexar }));
}

// Decifra os campos. Dado adulterado vira erro interno (nunca é mostrado pela metade).
async function abrir(campos) {
  const resposta = await postar(config.cripto, "/interno/dados/abrir", { campos });
  if (resposta.status === 422) throw new Error("Dado cifrado não pôde ser aberto.");
  return (await json(resposta)).valores;
}

// O serviço de criptografia aceita até 50 valores por pedido para cifrar e 100 para abrir
// (e no máximo 64 KB por corpo). Listas maiores (ex.: um extrato de um ano) vão em pedaços,
// na mesma ordem, uns depois dos outros.
const LOTE_PROTEGER = 50;
const LOTE_ABRIR = 100;

function emPedacos(lista, tamanho) {
  const pedacos = [];
  for (let i = 0; i < lista.length; i += tamanho) pedacos.push(lista.slice(i, i + tamanho));
  return pedacos;
}

// Vários valores do mesmo campo de uma vez (ex.: descrição do débito e do crédito de um Pix).
async function protegerLote(campo, valores) {
  const saida = [];
  for (const pedaco of emPedacos(valores, LOTE_PROTEGER)) {
    saida.push(...(await json(await postar(config.cripto, "/interno/dados/proteger-lote", { campo, valores: pedaco }))).cifrados);
  }
  return saida;
}

// Abre uma lista de cifrados do mesmo campo (ex.: o extrato inteiro). null continua null.
async function abrirLote(campo, cifrados) {
  if (!cifrados.length) return [];
  const saida = [];
  for (const pedaco of emPedacos(cifrados, LOTE_ABRIR)) {
    // Pedaço só de vazios não precisa ir à criptografia.
    if (pedaco.every((c) => c === null || c === undefined)) {
      saida.push(...pedaco.map(() => null));
      continue;
    }
    const resposta = await postar(config.cripto, "/interno/dados/abrir-lote", { campo, cifrados: pedaco.map((c) => c ?? null) });
    if (resposta.status === 422) throw new Error("Dado cifrado não pôde ser aberto.");
    saida.push(...(await json(resposta)).valores);
  }
  return saida;
}

// Documento grande (ex.: contrato de empréstimo inteiro). Devolve { cifrado, impressaoDigital }.
// A impressão digital (HMAC) é sempre igual para o mesmo texto: serve para provar que não mudou.
async function protegerDocumento(campo, valor) {
  return json(await postar(config.cripto, "/interno/dados/proteger-documento", { campo, valor }));
}

async function abrirDocumento(campo, cifrado) {
  const resposta = await postar(config.cripto, "/interno/dados/abrir-documento", { campo, cifrado });
  if (resposta.status === 422) throw new Error("Documento cifrado não pôde ser aberto.");
  return (await json(resposta)).valor;
}

// Índices cegos para buscar sem guardar o valor: { campo: valor } -> { campo: índice }.
async function indices(campos) {
  return (await json(await postar(config.cripto, "/interno/dados/indice", { campos }))).indices;
}

// 32 bytes aleatórios gerados pelo serviço de criptografia (gerador seguro do Python).
// Usados para a chave Pix aleatória e para o identificador de cada Pix.
async function bytesAleatorios() {
  const { token } = await json(await postar(config.cripto, "/interno/token/gerar", {}));
  return Buffer.from(token, "base64url");
}

// ------------------------------------------------------------ autenticação

// Confere a senha antes do Pix. Usa o mesmo contador de tentativas do login:
// errar várias vezes bloqueia o acesso, como no login.
async function confirmarSenha(usuarioId, senha) {
  // Rosto no lugar da senha: o app manda o passe "FACE.xxxx" que o rosto confirmado gerou
  // (vale 2 minutos e uma vez só). Vale em TODA operação que pede senha, sem mudar cada uma.
  if (typeof senha === "string" && senha.startsWith("FACE.")) {
    const biometria = require("./biometria"); // aqui para não criar ciclo na carga
    if (await biometria.consumirPasse(usuarioId, senha)) return;
    throw new ErroApi(400, "A confirmação pelo rosto expirou. Confirme de novo.", { password: "Confirme de novo com o rosto ou use a senha." });
  }
  const resposta = await postar(config.autenticacao, "/interno/senha/confirmar", { usuarioId, senha });
  if (resposta.status === 200) return;
  if (resposta.status >= 500) throw new ErroApi(...INDISPONIVEL);
  const corpo = await resposta.json().catch(() => ({}));
  if (resposta.status === 401) {
    // 400, e não 401: senha errada aqui não é sessão vencida, o app não deve tentar renovar.
    throw new ErroApi(400, "Senha incorreta.", { password: "Senha incorreta." });
  }
  throw new ErroApi(resposta.status, corpo.message || "Não foi possível confirmar a senha.");
}

module.exports = {
  proteger, abrir, protegerLote, abrirLote, protegerDocumento, abrirDocumento, indices, bytesAleatorios, confirmarSenha,
};
