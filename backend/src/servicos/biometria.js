// Biometria facial: cadastrar o rosto, confirmar com o rosto (no lugar da senha) e apagar.
//
// Quem faz o reconhecimento é o serviço Python (backend/biometria, porta 8003). Aqui fica o resto:
//
//   - Cadastro: pede a SENHA (o rosto ainda não existe) e o CONSENTIMENTO (LGPD, art. 11: dado sensível).
//     O Python devolve a assinatura do rosto já CIFRADA; aqui ela só é guardada, nunca aberta.
//   - Verificar: o Python abre a assinatura (pela criptografia), compara com as fotos novas e diz se confere.
//     Conferiu: gera um PASSE ("FACE.xxxx") que vale 2 minutos e UMA vez, no lugar da senha, em qualquer
//     operação do app (Pix, pagar, cartão, seguros...). Do passe, só o HMAC fica no banco.
//   - 5 rostos não reconhecidos seguidos: o rosto fica bloqueado por 15 minutos (a senha continua valendo).
//   - Apagar: a assinatura cifrada é apagada de verdade (vira NULL). Para usar de novo, cadastra de novo.
//   - As fotos passam pela memória e vão direto ao Python: nada é gravado nem fica em log.
//   - Face Pay em LOJAS (maquininha de outra pessoa): DESLIGADO por padrão. A pessoa liga, com a senha,
//     e escolhe o valor máximo por compra. Na loja, ela informa o CPF e o rosto é comparado só com o
//     cadastro desse CPF (1 para 1: nunca procuramos o rosto entre todos os clientes).

"use strict";

const { consultar } = require("../db");
const { config } = require("../config");
const { ErroApi, erroDeValidacao, INDISPONIVEL } = require("../utils/erros");
const formatar = require("../utils/formatadores");
const internos = require("./internos");
const auditoria = require("./auditoria");

const PREFIXO = "FACE.";
const VALIDADE_PASSE_SEGUNDOS = 120;
const MAXIMO_FALHAS = 5;
const BLOQUEIO_MINUTOS = 15;
const CAMPO_PASSE = "biometria_passe";
const SEM_TABELA = ["ER_NO_SUCH_TABLE", "ER_TABLEACCESS_DENIED_ERROR", "ER_BAD_FIELD_ERROR"];

// Chama o serviço Python. Fotos podem ser grandes e o reconhecimento leva ~1 s.
async function chamarPython(caminho, corpo) {
  if (!config.biometria.chave) throw new ErroApi(503, "Biometria facial não configurada neste servidor.");
  let resposta;
  try {
    resposta = await fetch(`${config.biometria.url}${caminho}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chave-interna": config.biometria.chave },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ErroApi(...INDISPONIVEL);
  }
  const dados = await resposta.json().catch(() => ({}));
  // 422 = problema na foto (sem rosto, escura, tremida, não virou...): a mensagem é para a pessoa.
  if (resposta.status === 422) throw new ErroApi(400, dados.message || "Não deu para ler o rosto. Tente de novo.");
  if (resposta.status !== 200) throw new ErroApi(...INDISPONIVEL);
  return dados;
}

// Fotos do app: lista de textos base64 (JPEG/PNG). O Python confere o conteúdo de verdade.
function lerFotos(corpo, quantidade) {
  const fotos = corpo?.photos;
  if (!Array.isArray(fotos) || fotos.length !== quantidade || fotos.some((f) => typeof f !== "string" || f.length < 100 || f.length > 2_100_000)) {
    throw erroDeValidacao({ photos: `Tire as ${quantidade} fotos que a câmera pede.` });
  }
  return fotos;
}

async function linhaDoUsuario(usuarioId) {
  const [linha] = await consultarBiometria(
    `SELECT id, status, template_cifrado, impressao, falhas_seguidas, criado_em, ultimo_uso,
            (bloqueada_ate IS NOT NULL AND bloqueada_ate > NOW()) AS bloqueada, bloqueada_ate
       FROM biometria_facial WHERE usuario_id = ?`,
    [usuarioId],
  );
  return linha || null;
}

// Consulta nas tabelas de biometria. Sem a migração 016: avisa com clareza (e não "erro interno").
async function consultarBiometria(sql, valores) {
  try {
    return await consultar(sql, valores);
  } catch (erro) {
    if (SEM_TABELA.includes(erro.code)) throw new ErroApi(503, "Biometria ainda não liberada neste servidor.");
    throw erro;
  }
}

// ------------------------------------------------------------ status

async function status(usuario) {
  let linha = null;
  try {
    linha = await linhaDoUsuario(usuario.usuarioId);
  } catch (erro) {
    if (erro.status !== 503) throw erro;
    return { available: false, enrolled: false, reason: erro.message };
  }
  const ativa = linha?.status === "ATIVA";
  let lojas = null;
  if (ativa) {
    try {
      [lojas] = await consultar("SELECT face_pay_lojas, face_pay_limite FROM biometria_facial WHERE id = ?", [linha.id]);
    } catch (erro) {
      if (!SEM_TABELA.includes(erro.code)) throw erro; // sem a migração 018: a opção ainda não existe
    }
  }
  return {
    available: Boolean(config.biometria.chave),
    enrolled: ativa,
    // Pagar com o rosto em lojas (maquininha de outra pessoa): null = opção ainda não liberada.
    storePayments: lojas ? { enabled: Boolean(Number(lojas.face_pay_lojas)), limit: formatar.reais(lojas.face_pay_limite) } : null,
    enrolledAt: ativa ? formatar.dataHora(linha.criado_em) : null,
    lastUse: ativa ? formatar.dataHora(linha.ultimo_uso) : null,
    lockedUntil: ativa && Number(linha.bloqueada) ? formatar.dataHora(linha.bloqueada_ate) : null,
  };
}

// ------------------------------------------------------------ cadastrar

async function cadastrar(corpo, usuario) {
  const fotos = lerFotos(corpo, 3);
  if (corpo?.consent !== true) throw erroDeValidacao({ consent: "Para usar o rosto, leia e aceite o termo." });
  if (typeof corpo?.password !== "string" || !corpo.password || corpo.password.startsWith(PREFIXO)) {
    // O cadastro sempre pede a SENHA: o rosto não pode cadastrar outro rosto.
    throw erroDeValidacao({ password: "Digite sua senha." });
  }
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);

  const r = await chamarPython("/interno/rosto/cadastrar", { fotos });
  await consultar(
    `INSERT INTO biometria_facial (usuario_id, cliente_id, template_cifrado, impressao, qualidade, versao, status, consentimento_em)
     VALUES (?, ?, ?, ?, ?, ?, 'ATIVA', NOW())
     ON DUPLICATE KEY UPDATE template_cifrado = VALUES(template_cifrado), impressao = VALUES(impressao),
       qualidade = VALUES(qualidade), versao = VALUES(versao), status = 'ATIVA', consentimento_em = NOW(),
       falhas_seguidas = 0, bloqueada_ate = NULL, criado_em = NOW()`,
    [usuario.usuarioId, usuario.clienteId, r.template, r.impressao, r.qualidade, r.versao],
  );
  await auditoria.registrar({ acao: "BIOMETRIA_CADASTRO", entidade: "biometria_facial", entidadeId: usuario.usuarioId, resultado: "SUCESSO", usuario });
  return { message: "Rosto cadastrado. Agora você pode usar o rosto no lugar da senha.", ...(await status(usuario)) };
}

// ------------------------------------------------------------ verificar (gera o passe)

async function verificar(corpo, usuario) {
  const fotos = lerFotos(corpo, 2);
  const acao = String(corpo?.action || "GERAL").replace(/[^A-Z_]/gi, "").slice(0, 40).toUpperCase() || "GERAL";
  const linha = await linhaDoUsuario(usuario.usuarioId);
  if (!linha || linha.status !== "ATIVA") throw new ErroApi(400, "Cadastre seu rosto primeiro (Perfil > Reconhecimento facial).");
  if (Number(linha.bloqueada)) {
    throw new ErroApi(429, "Muitas tentativas com o rosto. Use a senha ou espere 15 minutos.");
  }

  await conferirRosto(linha, fotos, usuario);

  // Passe de uso único: 32 bytes da criptografia; no banco, só o HMAC dele.
  const passe = (await internos.bytesAleatorios()).toString("base64url");
  const { [CAMPO_PASSE]: hash } = await internos.indices({ [CAMPO_PASSE]: passe });
  await consultar(
    `INSERT INTO biometria_token (usuario_id, token_hash, acao, expira_em) VALUES (?, ?, ?, NOW() + INTERVAL ${VALIDADE_PASSE_SEGUNDOS} SECOND)`,
    [usuario.usuarioId, hash, acao],
  );
  await auditoria.registrar({ acao: "BIOMETRIA_CONFERE", entidade: "biometria_facial", entidadeId: linha.id, resultado: "SUCESSO", usuario });
  return { message: "Rosto confirmado.", faceToken: `${PREFIXO}${passe}`, expiresIn: VALIDADE_PASSE_SEGUNDOS };
}

// Compara as fotos com o rosto guardado. Não conferiu: conta a falha (5 seguidas = 15 min bloqueado)
// e lança o erro. Usado pela confirmação no próprio app e pelo Face Pay na maquininha.
async function conferirRosto(linha, fotos, usuario) {
  const r = await chamarPython("/interno/rosto/verificar", { fotos, template: linha.template_cifrado, impressao: linha.impressao });
  if (r.adulterada) {
    await auditoria.registrarSemFalhar({ acao: "BIOMETRIA_ADULTERADA", entidade: "biometria_facial", entidadeId: linha.id, resultado: "FALHA", usuario });
    throw new ErroApi(400, "O cadastro de rosto precisa ser refeito. Use a senha.");
  }
  if (!r.confere) {
    const falhas = Number(linha.falhas_seguidas) + 1;
    const bloqueia = falhas >= MAXIMO_FALHAS;
    await consultar(
      `UPDATE biometria_facial SET falhas_seguidas = ?, bloqueada_ate = ${bloqueia ? `NOW() + INTERVAL ${BLOQUEIO_MINUTOS} MINUTE` : "bloqueada_ate"}
        WHERE id = ?`,
      [bloqueia ? 0 : falhas, linha.id],
    );
    await auditoria.registrarSemFalhar({ acao: "BIOMETRIA_NAO_CONFERE", entidade: "biometria_facial", entidadeId: linha.id, resultado: "FALHA", usuario });
    throw new ErroApi(400, bloqueia
      ? "Rosto não reconhecido. Por segurança, o rosto ficou bloqueado por 15 minutos: use a senha."
      : `Rosto não reconhecido. Tente de novo (${MAXIMO_FALHAS - falhas} tentativa(s) antes de bloquear).`);
  }
  await consultar("UPDATE biometria_facial SET falhas_seguidas = 0, ultimo_uso = NOW() WHERE id = ?", [linha.id]);
}

// ------------------------------------------------------------ Face Pay em lojas

// Liga/desliga pagar com o rosto em lojas e define o valor máximo por compra (com a SENHA, não o rosto).
async function configurarLojas(corpo, usuario) {
  if (typeof corpo?.enabled !== "boolean") throw erroDeValidacao({ enabled: "Informe ligar ou desligar." });
  const limite = Number(String(corpo?.limit ?? "200").replace(",", "."));
  if (!Number.isFinite(limite) || limite < 1 || limite > 2000) throw erroDeValidacao({ limit: "Escolha um limite de R$ 1 a R$ 2.000 por compra." });
  if (typeof corpo?.password !== "string" || !corpo.password || corpo.password.startsWith(PREFIXO)) {
    throw erroDeValidacao({ password: "Digite sua senha." });
  }
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  const r = await consultarBiometria(
    "UPDATE biometria_facial SET face_pay_lojas = ?, face_pay_limite = ? WHERE usuario_id = ? AND status = 'ATIVA'",
    [corpo.enabled ? 1 : 0, limite.toFixed(2), usuario.usuarioId],
  );
  if (!r.affectedRows) throw new ErroApi(400, "Cadastre seu rosto primeiro.");
  await auditoria.registrar({
    acao: corpo.enabled ? "FACE_PAY_LOJAS_LIGADO" : "FACE_PAY_LOJAS_DESLIGADO", entidade: "biometria_facial",
    entidadeId: usuario.usuarioId, resultado: "SUCESSO", usuario,
  });
  return {
    message: corpo.enabled
      ? `Pagar com o rosto em lojas ligado, até R$ ${limite.toFixed(2).replace(".", ",")} por compra.`
      : "Pagar com o rosto em lojas desligado.",
    ...(await status(usuario)),
  };
}

// Maquininha: confere o rosto de quem paga (achado pelo índice do CPF) no celular de quem recebe.
// A mesma mensagem para "não é cliente" e "não ligou a opção": quem recebe não descobre nada sobre o CPF.
const NAO_DA_PELO_ROSTO = "Não foi possível pagar com o rosto. Peça para a pessoa ligar \"Pagar com o rosto em lojas\" no app dela.";

async function conferirPagadorNaLoja(cpfHash, fotos, valorCentavos, usuarioLoja) {
  const [linha] = await consultarBiometria(
    `SELECT b.id, b.usuario_id, b.cliente_id, b.status, b.template_cifrado, b.impressao, b.falhas_seguidas,
            b.face_pay_lojas, b.face_pay_limite, (b.bloqueada_ate IS NOT NULL AND b.bloqueada_ate > NOW()) AS bloqueada
       FROM biometria_facial b JOIN cliente c ON c.id = b.cliente_id
      WHERE c.cpf_hash = ? AND b.status = 'ATIVA' LIMIT 1`,
    [cpfHash],
  );
  if (!linha || !Number(linha.face_pay_lojas)) throw new ErroApi(400, NAO_DA_PELO_ROSTO);
  if (Number(linha.bloqueada)) throw new ErroApi(429, "O rosto dessa pessoa está bloqueado por tentativas. Use outra forma de pagamento.");
  if (valorCentavos > Math.round(Number(linha.face_pay_limite) * 100)) {
    throw new ErroApi(400, "Valor acima do limite que a pessoa liberou para pagar com o rosto. Use cartão ou Pix.");
  }
  // As falhas contam no cadastro de QUEM PAGA (protege a pessoa de tentativas na loja).
  const quemPaga = { clienteId: Number(linha.cliente_id), usuarioId: Number(linha.usuario_id), ip: usuarioLoja.ip };
  await conferirRosto(linha, fotos, quemPaga);
  await auditoria.registrar({ acao: "FACE_PAY_LOJA", entidade: "biometria_facial", entidadeId: linha.id, resultado: "SUCESSO", usuario: quemPaga });
  return quemPaga;
}

// Usa (e queima) um passe. Chamado por internos.confirmarSenha quando a "senha" começa com FACE.
async function consumirPasse(usuarioId, texto) {
  const passe = String(texto).slice(PREFIXO.length);
  if (!/^[A-Za-z0-9_-]{30,64}$/.test(passe)) return false;
  const { [CAMPO_PASSE]: hash } = await internos.indices({ [CAMPO_PASSE]: passe });
  const r = await consultarBiometria(
    `UPDATE biometria_token SET usado_em = NOW()
      WHERE token_hash = ? AND usuario_id = ? AND usado_em IS NULL AND expira_em > NOW()`,
    [hash, usuarioId],
  );
  return r.affectedRows === 1;
}

// ------------------------------------------------------------ apagar (LGPD)

async function apagar(corpo, usuario) {
  if (typeof corpo?.password !== "string" || !corpo.password) throw erroDeValidacao({ password: "Digite sua senha." });
  await internos.confirmarSenha(usuario.usuarioId, corpo.password);
  const r = await consultar(
    `UPDATE biometria_facial SET template_cifrado = NULL, impressao = NULL, qualidade = NULL, status = 'APAGADA',
            falhas_seguidas = 0, bloqueada_ate = NULL
      WHERE usuario_id = ? AND status = 'ATIVA'`,
    [usuario.usuarioId],
  );
  if (!r.affectedRows) throw new ErroApi(400, "Você não tem rosto cadastrado.");
  // Passes ainda não usados deixam de valer.
  await consultar("UPDATE biometria_token SET usado_em = NOW() WHERE usuario_id = ? AND usado_em IS NULL", [usuario.usuarioId]);
  await auditoria.registrar({ acao: "BIOMETRIA_APAGADA", entidade: "biometria_facial", entidadeId: usuario.usuarioId, resultado: "SUCESSO", usuario });
  return { message: "Seu rosto foi apagado do Parabon Bank." };
}

module.exports = { status, cadastrar, verificar, consumirPasse, apagar, configurarLojas, conferirPagadorNaLoja, lerFotos, PREFIXO };
