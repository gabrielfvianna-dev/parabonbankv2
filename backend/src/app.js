// Monta o servidor dos módulos: proteção de entrada, rotas e tratamento de erros.

"use strict";

const express = require("express");

const { config } = require("./config");
const { somenteLocal, exigirGateway } = require("./middlewares/autenticacao");
const { rotaNaoEncontrada, tratarErros } = require("./middlewares/erros");

const app = express();

// Não revela que é Express e nunca confia em cabeçalho de proxy para descobrir o IP.
app.disable("x-powered-by");
app.set("trust proxy", false);

app.use(somenteLocal);
// Fotos do rosto são maiores que o resto: só as rotas de biometria aceitam até 4 MB.
app.use("/api/biometria", express.json({ limit: "4mb", strict: true }));
// Face Pay na maquininha também manda fotos.
app.use(/^\/api\/maquininha\/\d+\/rosto$/, express.json({ limit: "4mb", strict: true }));
app.use(express.json({ limit: config.maxCorpo, strict: true }));

app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Saúde: usada pelo iniciar.js para saber se o módulo subiu (só responde localmente).
app.get("/interno/saude", (req, res) => res.json({ status: "ok" }));

// Tudo em /api exige a chave do gateway e a identidade do cliente logado.
app.use("/api", exigirGateway);
app.use("/api/clientes", require("./rotas/clientes"));
app.use("/api/contas", require("./rotas/contas"));
app.use("/api/pix", require("./rotas/pix"));
app.use("/api/boletos", require("./rotas/boletos"));
app.use("/api/credito", require("./rotas/credito"));
app.use("/api/cartoes", require("./rotas/cartoes"));
app.use("/api/seguros", require("./rotas/seguros"));
app.use("/api/faturas", require("./rotas/faturas"));
app.use("/api/lembretes", require("./rotas/lembretes"));
app.use("/api/extrato", require("./rotas/extrato"));
app.use("/api/contestacoes", require("./rotas/contestacoes"));
app.use("/api/biometria", require("./rotas/biometria"));
app.use("/api/empresas", require("./rotas/empresas"));
app.use("/api/maquininha", require("./rotas/maquininha"));
if (config.permitirDepositoTeste) {
  app.use("/api/dev", require("./rotas/dev"));
}

app.use(rotaNaoEncontrada);
app.use(tratarErros);

module.exports = app;
