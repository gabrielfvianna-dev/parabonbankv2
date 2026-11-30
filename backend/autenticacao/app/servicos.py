"""Regras de autenticação: cadastro, login, logout, sessão e confirmação de senha.

Fluxo do login (etapas do docs/FLUXO_DE_AUTENTICACAO.md):
  3 validação -> 4 banco consulta o usuário -> 5 criptografia verifica a senha
  -> 6 criptografia assina os JWT (access e refresh) -> 7 banco guarda o hash do refresh.

Access token: JWT de curta duração enviado em cada requisição.
Refresh token: JWT trocado a cada renovação; reutilizar um antigo encerra a sessão.
Revogação: todo access token é conferido contra a linha da sessão (status ATIVA).
"""

import hmac
from datetime import datetime

import pymysql

from app import config, cripto, formatadores, repositorio as repo
from app import seguranca_conta
from app.banco import transacao
from app.erros import BLOQUEADO, ErroApi
from app.validacoes import (
    nascimento_para_sql, normalizar_cnpj, somente_numeros, texto, tipo_de_documento, tipo_pessoa,
    validar_cadastro, validar_login,
)

CREDENCIAIS_INVALIDAS = (401, "E-mail, CPF/CNPJ ou senha inválidos.")
SEM_PERMISSAO = (403, "Acesso não permitido. Entre em contato com o banco.")
SESSAO_INVALIDA = (401, "Sessão inválida. Faça login novamente.")
SESSAO_EXPIRADA = (401, "Sessão expirada. Faça login novamente.")
SESSAO_REVOGADA = (401, "Sessão encerrada por segurança. Faça login novamente.")


# ---------------------------------------------------------------- cadastro


def _erro_de_validacao(erros: dict) -> ErroApi:
    # O app mostra só a "message": por isso ela já lista o que está errado, um item por linha.
    detalhes = "\n".join(f"• {texto_erro}" for texto_erro in erros.values())
    return ErroApi(400, f"Corrija os dados abaixo:\n{detalhes}", erros)


def cadastrar(corpo: dict, ip: str | None) -> dict:
    erros = validar_cadastro(corpo)
    if erros:
        raise _erro_de_validacao(erros)

    # PF: conta pessoal com CPF. PJ: conta empresarial com CNPJ
    # (nome = razão social, nome social = nome fantasia, data = abertura da empresa).
    tipo = tipo_pessoa(corpo)
    documento = "cpf" if tipo == "PF" else "cnpj"
    valor_documento = somente_numeros(corpo["cpf"]) if tipo == "PF" else normalizar_cnpj(corpo["cnpj"])

    # Documento, e-mail e telefone são cifrados antes de chegar ao banco.
    cifrados, indices = cripto.proteger(
        {
            documento: valor_documento,
            "email": texto(corpo["email"]).strip().lower(),
            "telefone": somente_numeros(corpo["phone"]),
        },
        indexar=[documento, "email"],
    )
    nome_fantasia = texto(corpo.get("tradeName")).strip()[:150] if tipo == "PJ" else ""
    dados = {
        "tipo_pessoa": tipo,
        "nome": texto(corpo["fullName"]).strip(),
        "nome_social": nome_fantasia or None,
        "nascimento": nascimento_para_sql(corpo["birthDate"]),
        f"{documento}_hash": indices[documento],
        f"{documento}_cifrado": cifrados[documento],
        "email_hash": indices["email"],
        "email_cifrado": cifrados["email"],
        "telefone_cifrado": cifrados["telefone"],
    }
    # Mensagem única para documento ou e-mail repetido: não revela qual dos dois já existe.
    nome_documento = "CPF" if tipo == "PF" else "CNPJ"
    duplicado = ErroApi(409, f"Já existe uma conta com este {nome_documento} ou e-mail. Faça login ou use outros dados.")

    with transacao() as cur:
        if repo.buscar_duplicados(cur, indices[documento], dados["email_hash"]):
            raise duplicado

    # O PIN é validado, mas não é gravado: o banco não possui coluna para ele.
    senha_hash = cripto.gerar_hash_senha(corpo["password"])

    try:
        with transacao() as cur:
            cliente_id = repo.inserir_cliente(cur, dados)
            usuario_id = repo.inserir_usuario(cur, cliente_id, senha_hash)
            agencia_id = repo.buscar_agencia_padrao(cur, config.BANCO_CODIGO, config.AGENCIA_CODIGO)
            conta_id = repo.abrir_conta(cur, agencia_id, "DIGITAL" if tipo == "PF" else "EMPRESARIAL")
            repo.inserir_titularidade(cur, conta_id, cliente_id)
            for acao in ("CADASTRO", "ACEITE_TERMOS"):
                repo.registrar_auditoria(
                    cur, acao=acao, entidade="cliente", entidade_id=cliente_id, resultado="SUCESSO",
                    cliente_id=cliente_id, usuario_id=usuario_id, ip=ip,
                )
            cliente = repo.buscar_cliente(cur, cliente_id)
            conta = repo.buscar_conta_principal(cur, cliente_id)
    except pymysql.err.IntegrityError as erro:
        if erro.args and erro.args[0] == 1062:  # cadastro simultâneo barrado pelo UNIQUE
            raise duplicado from erro
        raise

    return {
        "message": "Conta criada com sucesso.",
        "cliente": _cliente_para_app(cliente),
        "conta": formatadores.conta(conta),
    }


def _cliente_para_app(linha: dict) -> dict:
    """Decifra CPF ou CNPJ, e-mail e telefone só para montar a resposta ao próprio cliente."""
    cifrados = {
        campo: linha[f"{campo}_cifrado"]
        for campo in ("cpf", "cnpj", "email", "telefone")
        if linha.get(f"{campo}_cifrado")
    }
    valores = cripto.abrir(cifrados) if cifrados else {}
    return formatadores.cliente({**linha, **{campo: valores.get(campo) for campo in ("cpf", "cnpj", "email", "telefone")}})


# ------------------------------------------------------------------- login


def _auditar(acao: str, entidade: str, resultado: str, **campos) -> None:
    with transacao() as cur:
        repo.registrar_auditoria(cur, acao=acao, entidade=entidade, resultado=resultado, **campos)


def _senha_errada(usuario_id: int) -> bool:
    with transacao() as cur:
        return repo.registrar_senha_errada(
            cur, usuario_id, config.LOGIN_MAX_TENTATIVAS, config.LOGIN_BLOQUEIO_MINUTOS
        )


def login(corpo: dict, ip: str | None) -> dict:
    erros = validar_login(corpo)
    if erros:
        raise _erro_de_validacao(erros)

    identificador = texto(corpo["identifier"]).strip()
    senha = texto(corpo["password"])
    # Login com e-mail, CPF (conta pessoal) ou CNPJ (conta empresarial).
    tipo = tipo_de_documento(identificador)
    usuario = None
    if tipo:
        valor = {
            "email": identificador.lower(),
            "cpf": somente_numeros(identificador),
            "cnpj": normalizar_cnpj(identificador),
        }[tipo]
        indice = cripto.indice(tipo, valor[:255])
        with transacao() as cur:
            usuario = repo.buscar_para_login(cur, tipo, indice)

    if not usuario:
        cripto.verificar_senha(senha, None)  # mesmo tempo de resposta de um usuário real
        # Tentativa suspeita (comum em credential stuffing): fica na auditoria sem cliente.
        _auditar("LOGIN_IDENTIFICADOR_INEXISTENTE", "usuario_acesso", "FALHA", ip=ip)
        raise ErroApi(*CREDENCIAIS_INVALIDAS)

    auditoria = {
        "cliente_id": usuario["id"], "usuario_id": usuario["usuario_id"],
        "entidade_id": usuario["usuario_id"], "ip": ip,
    }

    if int(usuario["bloqueado"]):
        _auditar("LOGIN", "usuario_acesso", "FALHA", **auditoria)
        raise ErroApi(*BLOQUEADO)

    valida, novo_hash = cripto.verificar_senha(senha, usuario["senha_hash"])

    if not valida:
        bloqueou = _senha_errada(usuario["usuario_id"])
        _auditar("LOGIN", "usuario_acesso", "FALHA", **auditoria)
        raise ErroApi(*(BLOQUEADO if bloqueou else CREDENCIAIS_INVALIDAS))

    if usuario["status"] != "ATIVO" or usuario["usuario_status"] != "ATIVO":
        _auditar("LOGIN", "usuario_acesso", "FALHA", **auditoria)
        raise ErroApi(*SEM_PERMISSAO)

    # Duas etapas ativas: a senha estava certa, mas a sessão só sai depois do código do app autenticador.
    if seguranca_conta.exige_2fa(usuario["usuario_id"]):
        with transacao() as cur:
            repo.limpar_tentativas(cur, usuario["usuario_id"])
            if novo_hash:
                repo.atualizar_senha_hash(cur, usuario["usuario_id"], novo_hash)
            repo.registrar_auditoria(cur, acao="LOGIN_SENHA_OK_2FA", entidade="usuario_acesso", resultado="SUCESSO", **auditoria)
        return {
            "message": "Digite o código do seu app autenticador.",
            "twoFactorRequired": True,
            "challenge": seguranca_conta.criar_desafio(usuario["usuario_id"], ip),
        }

    return _abrir_sessao(usuario, novo_hash, ip, auditoria)


def login_segundo_passo(corpo: dict, ip: str | None) -> dict:
    """Segundo passo do login com 2FA: desafio + código do app (ou um código de reserva)."""
    usuario_id = seguranca_conta.concluir_desafio(corpo, ip)
    with transacao() as cur:
        usuario = repo.buscar_usuario(cur, usuario_id)
    if not usuario or usuario["status"] != "ATIVO":
        raise ErroApi(*CREDENCIAIS_INVALIDAS)
    if int(usuario["bloqueado"]):
        raise ErroApi(*BLOQUEADO)
    dados = {"id": usuario["cliente_id"], "usuario_id": usuario_id}
    auditoria = {"cliente_id": usuario["cliente_id"], "usuario_id": usuario_id, "entidade_id": usuario_id, "ip": ip}
    return _abrir_sessao(dados, None, ip, auditoria)


def _abrir_sessao(usuario: dict, novo_hash, ip: str | None, auditoria: dict) -> dict:
    """Cria a sessão e devolve os tokens (login normal ou depois do segundo passo)."""
    refresh_jti, refresh_hash = cripto.gerar_identificador()

    with transacao() as cur:
        repo.limpar_tentativas(cur, usuario["usuario_id"])
        repo.registrar_login(cur, usuario["usuario_id"])
        repo.atualizar_ultimo_acesso(cur, usuario["id"])
        if novo_hash:
            repo.atualizar_senha_hash(cur, usuario["usuario_id"], novo_hash)
        sessao = repo.inserir_sessao(cur, usuario["id"], refresh_hash, config.SESSAO_MINUTOS, ip)
        tokens = _emitir_tokens(usuario["id"], sessao["id"], sessao["segundos_restantes"], refresh_jti)
        repo.registrar_auditoria(cur, acao="LOGIN", entidade="usuario_acesso", resultado="SUCESSO", **auditoria)
        cliente = repo.buscar_cliente(cur, usuario["id"])

    return {"message": "Login realizado com sucesso.", **tokens, "cliente": _cliente_para_app(cliente)}


# ------------------------------------------------------------------ sessão


def _epoch_para_app(segundos: int) -> str:
    return datetime.fromtimestamp(segundos).strftime("%Y-%m-%dT%H:%M:%S")


def _emitir_tokens(cliente_id: int, sessao_id: int, segundos_restantes: int, refresh_jti: str) -> dict:
    """Assina o par access/refresh. O refresh nunca passa do fim da sessão."""
    restantes = max(int(segundos_restantes), 1)
    ttl_access = min(config.ACCESS_MINUTOS * 60, restantes)
    access = cripto.assinar_jwt(cliente_id, sessao_id, "access", ttl_access)
    refresh = cripto.assinar_jwt(cliente_id, sessao_id, "refresh", restantes, jti=refresh_jti)
    return {
        "token": access["token"],
        "tokenType": "Bearer",
        "expiresIn": ttl_access,
        "expiresAt": _epoch_para_app(access["expiraEm"]),
        "refreshToken": refresh["token"],
        "refreshExpiresAt": _epoch_para_app(refresh["expiraEm"]),
    }


def _conferir_jwt(token: str, tipo: str) -> dict:
    try:
        return cripto.verificar_jwt(token, tipo)
    except cripto.TokenRecusado as erro:
        raise ErroApi(*(SESSAO_EXPIRADA if erro.motivo == "expirado" else SESSAO_INVALIDA)) from erro


def _sessao_ativa(dados: dict) -> dict:
    """Confere no banco se a sessão do token ainda vale (revogação)."""
    with transacao() as cur:
        sessao = repo.buscar_sessao(cur, dados["sessaoId"])
        if not sessao or int(sessao["cliente_id"]) != dados["clienteId"] or sessao["status"] != "ATIVA":
            raise ErroApi(*SESSAO_INVALIDA)
        expirada = bool(int(sessao["expirada"]))
        if expirada:
            repo.expirar_sessao(cur, sessao["sessao_id"])
    if expirada:
        raise ErroApi(*SESSAO_EXPIRADA)
    if sessao["cliente_status"] != "ATIVO" or sessao["usuario_status"] != "ATIVO":
        raise ErroApi(*SEM_PERMISSAO)
    return sessao


def _revogar_por_reuso(sessao: dict, ip: str | None) -> None:
    with transacao() as cur:
        repo.encerrar_sessao(cur, sessao["sessao_id"])
        repo.registrar_auditoria(
            cur, acao="REUSO_REFRESH_TOKEN", entidade="sessao", entidade_id=sessao["sessao_id"],
            resultado="FALHA", cliente_id=sessao["cliente_id"], usuario_id=sessao["usuario_id"], ip=ip,
        )


def token_do_cabecalho(authorization: str) -> str:
    tipo, _, token = (authorization or "").partition(" ")
    if tipo != "Bearer" or not token:
        raise ErroApi(401, "Faça login para continuar.")
    return token.strip()


def validar_sessao(token: str) -> dict:
    """Usado pelo gateway antes de liberar qualquer rota protegida."""
    sessao = _sessao_ativa(_conferir_jwt(token, "access"))
    return {
        "sessaoId": int(sessao["sessao_id"]),
        "clienteId": int(sessao["cliente_id"]),
        "usuarioId": int(sessao["usuario_id"]),
    }


def renovar(refresh_token, ip: str | None) -> dict:
    """Troca o refresh token por um novo par. Refresh já usado encerra a sessão."""
    if not isinstance(refresh_token, str) or not refresh_token:
        raise ErroApi(400, "Verifique os dados informados.", {"refreshToken": "Informe o refresh token."})
    dados = _conferir_jwt(refresh_token, "refresh")
    sessao = _sessao_ativa(dados)

    if not hmac.compare_digest(sessao["token_hash"], dados["jtiHash"]):
        _revogar_por_reuso(sessao, ip)
        raise ErroApi(*SESSAO_REVOGADA)

    novo_jti, novo_hash = cripto.gerar_identificador()
    tokens = None
    with transacao() as cur:
        if repo.trocar_refresh(cur, sessao["sessao_id"], dados["jtiHash"], novo_hash):
            tokens = _emitir_tokens(
                int(sessao["cliente_id"]), int(sessao["sessao_id"]), sessao["segundos_restantes"], novo_jti
            )
    if tokens is None:  # outro pedido usou o mesmo refresh ao mesmo tempo
        _revogar_por_reuso(sessao, ip)
        raise ErroApi(*SESSAO_REVOGADA)
    repo.marcar_uso_sessao(int(sessao["sessao_id"]), ip)  # "último uso" na tela Aparelhos conectados

    return {"message": "Sessão renovada.", **tokens}


def logout(token: str, ip: str | None) -> dict:
    sessao = validar_sessao(token)
    with transacao() as cur:
        repo.encerrar_sessao(cur, sessao["sessaoId"])
        repo.registrar_auditoria(
            cur, acao="LOGOUT", entidade="sessao", entidade_id=sessao["sessaoId"], resultado="SUCESSO",
            cliente_id=sessao["clienteId"], usuario_id=sessao["usuarioId"], ip=ip,
        )
    return {"message": "Sessão encerrada."}


# ------------------------------------------------- confirmação de senha (Pix)


def confirmar_senha(usuario_id: int, senha: str, ip: str | None) -> dict:
    """Confere a senha de um usuário já logado (ex.: antes de enviar Pix).

    Usa o mesmo contador de tentativas do login.
    """
    with transacao() as cur:
        usuario = repo.buscar_usuario(cur, usuario_id)
    if not usuario:
        raise ErroApi(404, "Usuário não encontrado.")

    auditoria = {"cliente_id": usuario["cliente_id"], "usuario_id": usuario_id,
                 "entidade_id": usuario_id, "ip": ip}

    if int(usuario["bloqueado"]):
        raise ErroApi(*BLOQUEADO)

    valida, novo_hash = cripto.verificar_senha(senha, usuario["senha_hash"])

    if not valida:
        bloqueou = _senha_errada(usuario_id)
        _auditar("CONFIRMACAO_SENHA", "usuario_acesso", "FALHA", **auditoria)
        if bloqueou:
            raise ErroApi(*BLOQUEADO)
        raise ErroApi(401, "Senha incorreta.", {"password": "Senha incorreta."})

    with transacao() as cur:
        repo.limpar_tentativas(cur, usuario_id)
        if novo_hash:
            repo.atualizar_senha_hash(cur, usuario_id, novo_hash)

    return {"valida": True}
