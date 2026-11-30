// Configuração dos módulos de clientes, contas e Pix, lida do backend/.env.
//
// Estes módulos só aceitam chamadas do gateway (127.0.0.1, com X-Chave-Gateway).
// Não fazem criptografia nem conferem senha sozinhos: pedem ao serviço de
// criptografia (8001) e ao de autenticação (8002), cada um com sua chave interna.

"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Lê o .env linha a linha (NOME=valor). O que já estiver no ambiente tem prioridade.
function carregarEnv() {
  const arquivo = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(arquivo)) return;
  for (const linha of fs.readFileSync(arquivo, "utf8").split(/\r?\n/)) {
    const texto = linha.trim();
    if (!texto || texto.startsWith("#") || !texto.includes("=")) continue;
    const posicao = texto.indexOf("=");
    const nome = texto.slice(0, posicao).trim();
    if (process.env[nome] === undefined) process.env[nome] = texto.slice(posicao + 1).trim();
  }
}

carregarEnv();

const inteiro = (nome, padrao) => {
  const valor = Number.parseInt(process.env[nome] || "", 10);
  return Number.isFinite(valor) ? valor : padrao;
};

const config = {
  host: process.env.API_HOST || "127.0.0.1",
  porta: inteiro("API_PORTA", 3001),

  // Mesma chave de API_CHAVE_GATEWAY no backend/gateway/.env.
  chaveGateway: process.env.API_CHAVE_GATEWAY || "",

  cripto: {
    url: (process.env.CRIPTO_URL || "http://127.0.0.1:8001").replace(/\/$/, ""),
    chave: process.env.CRIPTO_CHAVE_INTERNA || "",
  },
  autenticacao: {
    url: (process.env.AUTH_URL || "http://127.0.0.1:8002").replace(/\/$/, ""),
    chave: process.env.AUTH_CHAVE_INTERNA || "",
  },
  // Biometria facial (Python). Sem a chave, o app continua funcionando só com senha.
  biometria: {
    url: (process.env.BIO_URL || "http://127.0.0.1:8003").replace(/\/$/, ""),
    chave: process.env.BIO_CHAVE_INTERNA || "",
  },

  db: {
    host: process.env.DB_HOST || "localhost",
    port: inteiro("DB_PORT", 3306),
    user: process.env.DB_USER || "",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "sistema_bancario",
  },

  pix: {
    // Limite por Pix e quantas chaves cada conta pode ter (Banco Central: 5 para pessoa, 20 para empresa).
    valorMaximoCentavos: inteiro("PIX_VALOR_MAXIMO_CENTAVOS", 500000), // R$ 5.000,00
    maximoChaves: inteiro("PIX_MAXIMO_CHAVES", 5),
    maximoChavesEmpresa: inteiro("PIX_MAXIMO_CHAVES_EMPRESA", 20),
  },

  credito: {
    // Selic em % ao ano, base do Pronampe (Selic + 6% ao ano). Atualize no .env quando o Copom mudar.
    selicAnual: Number.parseFloat(process.env.SELIC_ANUAL || "15") || 15,
  },

  // Depósito de teste (POST /api/dev/depositar): só para desenvolvimento. Em produção: false.
  permitirDepositoTeste: process.env.PERMITIR_DEPOSITO_TESTE === "true",

  maxCorpo: "10kb",
};

// Impede subir com configuração insegura.
function validar() {
  const problemas = [];
  if (!["127.0.0.1", "::1"].includes(config.host)) problemas.push("API_HOST deve ser 127.0.0.1: o acesso externo passa pelo gateway.");
  if (config.chaveGateway.length < 32) problemas.push("API_CHAVE_GATEWAY ausente ou com menos de 32 caracteres.");
  if (config.cripto.chave.length < 32) problemas.push("CRIPTO_CHAVE_INTERNA ausente ou com menos de 32 caracteres.");
  if (config.autenticacao.chave.length < 32) problemas.push("AUTH_CHAVE_INTERNA ausente ou com menos de 32 caracteres.");
  if (!config.db.user) problemas.push("DB_USER não definido.");
  if (config.db.user === "root") problemas.push("DB_USER=root não é permitido: use parabon_api.");
  if (problemas.length) throw new Error(problemas.join("\n"));
}

module.exports = { config, validar };
