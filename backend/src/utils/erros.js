// Erro padrão devolvido ao app: { "message": "...", "errors": { "campo": "..." } }.
// Mesmo formato do serviço de autenticação, para o app tratar tudo igual.

"use strict";

class ErroApi extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }

  corpo() {
    return this.errors ? { message: this.message, errors: this.errors } : { message: this.message };
  }
}

// Junta os erros de validação numa mensagem só, um por linha (o app mostra só a "message").
function erroDeValidacao(erros) {
  const detalhes = Object.values(erros).map((mensagem) => `• ${mensagem}`).join("\n");
  return new ErroApi(400, `Corrija os dados abaixo:\n${detalhes}`, erros);
}

const INDISPONIVEL = [503, "Serviço temporariamente indisponível. Tente novamente em instantes."];

module.exports = { ErroApi, erroDeValidacao, INDISPONIVEL };
