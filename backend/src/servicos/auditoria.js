// Registro de auditoria: quem fez o quê, quando, de qual IP e se deu certo.
// A aplicação só insere: o usuário parabon_api não pode alterar nem apagar o histórico.

"use strict";

const { consultar } = require("../db");

async function registrar({ acao, entidade, entidadeId = null, resultado, usuario }, executar = consultar) {
  await executar(
    `INSERT INTO auditoria (cliente_id, usuario_id, acao, entidade, entidade_id, ip, resultado)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [usuario?.clienteId ?? null, usuario?.usuarioId ?? null, acao, entidade, entidadeId,
      usuario?.ip ? String(usuario.ip).slice(0, 45) : null, resultado],
  );
}

// Para falhas: a auditoria não pode esconder o erro original se ela mesma falhar.
async function registrarSemFalhar(dados) {
  try {
    await registrar(dados);
  } catch (erro) {
    console.error("erro ao gravar auditoria:", erro.code || erro.name);
  }
}

module.exports = { registrar, registrarSemFalhar };
