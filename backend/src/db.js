// Conexão com o MySQL (usuário parabon_api, com permissões mínimas).
//
// Todo SQL usa "?" com os valores separados: o driver escapa tudo, sem SQL Injection.
// Datas voltam como texto ("AAAA-MM-DD HH:MM:SS") e DECIMAL como texto ("123.45"),
// para não perder centavos nem mudar de fuso no caminho.

"use strict";

const mysql = require("mysql2/promise");
const { config } = require("./config");

const pool = mysql.createPool({
  ...config.db,
  connectionLimit: 10,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: false,
  charset: "utf8mb4",
});

// Consulta simples, fora de transação. Devolve as linhas.
async function consultar(sql, valores = []) {
  const [linhas] = await pool.query(sql, valores);
  return linhas;
}

// Executa várias operações como uma só: ou tudo grava, ou nada grava.
async function transacao(trabalho) {
  const conexao = await pool.getConnection();
  try {
    await conexao.beginTransaction();
    const consultarNaTransacao = async (sql, valores = []) => (await conexao.query(sql, valores))[0];
    const resultado = await trabalho(consultarNaTransacao);
    await conexao.commit();
    return resultado;
  } catch (erro) {
    await conexao.rollback().catch(() => {});
    throw erro;
  } finally {
    conexao.release();
  }
}

module.exports = { pool, consultar, transacao };
