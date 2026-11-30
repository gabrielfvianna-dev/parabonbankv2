"""Segurança da conta (tela Configurações): duas etapas (2FA), trocar senha, aparelhos conectados e contato.

Tudo aqui exige a sessão (token) da própria pessoa. O que muda algo importante pede a SENHA
(nunca só o rosto: estas são as chaves da conta).

Duas etapas (2FA) com app autenticador:
  1. iniciar   (senha)  -> segredo novo (PENDENTE), mostrado UMA vez: link otpauth:// e a chave para digitar.
  2. confirmar (código) -> ATIVO + 8 códigos de reserva (mostrados uma vez; guardamos só o HMAC).
  3. No login: senha certa + 2FA ativo -> "desafio" (5 min, 5 tentativas) -> código do app (ou de reserva) -> sessão.
  4. desativar (senha + código) -> o segredo é APAGADO (NULL) e os códigos de reserva deixam de valer.
O segredo fica CIFRADO pelo serviço de criptografia. O mesmo código não vale duas vezes (anti-repetição).

Trocar senha: senha atual + nova forte (mesmas regras do cadastro) -> os OUTROS aparelhos são desconectados.
Antes da migração 019, as tabelas de 2FA não existem: o login continua normal (sem 2FA) e as telas avisam.
"""

import secrets

import pymysql

from app import cripto, totp
from app import repositorio as repo
from app.banco import transacao
from app.erros import ErroApi
from app.validacoes import email_valido, senha_valida, somente_numeros, telefone_valido, texto

_TABELA_FALTANDO = (1146, 1142, 1054)  # tabela não existe / sem permissão / coluna não existe
SEM_2FA_NO_SERVIDOR = (503, "Autenticação em duas etapas ainda não liberada neste servidor.")
DESAFIO_MINUTOS = 5
DESAFIO_TENTATIVAS = 5


def _falta_migracao(erro: Exception) -> bool:
    return isinstance(erro, (pymysql.err.ProgrammingError, pymysql.err.OperationalError)) and erro.args[0] in _TABELA_FALTANDO


def _auditar(cur, acao: str, sessao: dict, ip: str | None, resultado: str = "SUCESSO") -> None:
    repo.registrar_auditoria(
        cur, acao=acao, entidade="usuario_acesso", entidade_id=sessao["usuarioId"], resultado=resultado,
        cliente_id=sessao["clienteId"], usuario_id=sessao["usuarioId"], ip=ip,
    )


def _exigir_senha(sessao: dict, senha, ip: str | None) -> None:
    from app import servicos  # aqui para não criar ciclo na carga

    if not isinstance(senha, str) or not senha:
        raise ErroApi(400, "Digite sua senha.", {"password": "Digite sua senha."})
    if senha.startswith("FACE."):
        raise ErroApi(400, "Aqui é preciso a senha (o rosto não troca as chaves da conta).", {"password": "Digite sua senha."})
    servicos.confirmar_senha(sessao["usuarioId"], senha, ip)


def _linha_2fa(cur, usuario_id: int) -> dict | None:
    cur.execute(
        "SELECT usuario_id, segredo_cifrado, status, ultimo_passo, ativado_em FROM usuario_dois_fatores WHERE usuario_id = %s",
        (usuario_id,),
    )
    return cur.fetchone()


def _segredo(linha: dict) -> str:
    return cripto.abrir({"totp_segredo": linha["segredo_cifrado"]})["totp_segredo"]


# ------------------------------------------------------------------ 2FA: estado e configuração


def status_2fa(sessao: dict) -> dict:
    try:
        with transacao() as cur:
            linha = _linha_2fa(cur, sessao["usuarioId"])
            cur.execute(
                "SELECT COUNT(*) AS n FROM usuario_codigo_reserva WHERE usuario_id = %s AND usado_em IS NULL",
                (sessao["usuarioId"],),
            )
            restantes = int(cur.fetchone()["n"])
    except Exception as erro:
        if _falta_migracao(erro):
            return {"available": False, "enabled": False, "reason": SEM_2FA_NO_SERVIDOR[1]}
        raise
    ativo = bool(linha) and linha["status"] == "ATIVO"
    return {
        "available": True,
        "enabled": ativo,
        "pending": bool(linha) and linha["status"] == "PENDENTE",
        "enabledAt": linha["ativado_em"].strftime("%Y-%m-%dT%H:%M:%S") if ativo and linha["ativado_em"] else None,
        "backupCodesLeft": restantes if ativo else 0,
    }


def iniciar_2fa(sessao: dict, corpo: dict, ip: str | None) -> dict:
    _exigir_senha(sessao, corpo.get("password"), ip)
    segredo = totp.novo_segredo()
    cifrados, _ = cripto.proteger({"totp_segredo": segredo}, [])
    try:
        with transacao() as cur:
            linha = _linha_2fa(cur, sessao["usuarioId"])
            if linha and linha["status"] == "ATIVO":
                raise ErroApi(400, "A autenticação em duas etapas já está ativa.")
            cur.execute(
                """INSERT INTO usuario_dois_fatores (usuario_id, segredo_cifrado, status, ultimo_passo)
                   VALUES (%s, %s, 'PENDENTE', 0)
                   ON DUPLICATE KEY UPDATE segredo_cifrado = VALUES(segredo_cifrado), status = 'PENDENTE', ultimo_passo = 0""",
                (sessao["usuarioId"], cifrados["totp_segredo"]),
            )
            _auditar(cur, "2FA_INICIAR", sessao, ip)
            cliente = repo.buscar_cliente(cur, sessao["clienteId"])
    except Exception as erro:
        if _falta_migracao(erro):
            raise ErroApi(*SEM_2FA_NO_SERVIDOR) from erro
        raise
    conta = (cliente.get("nome_social") or cliente.get("nome_completo") or "Cliente").split(" ")[0]
    # Mostrado só agora: depois disso, o segredo só existe cifrado.
    return {
        "secret": " ".join(segredo[i:i + 4] for i in range(0, len(segredo), 4)),
        "otpauthUrl": totp.link_do_app(segredo, conta),
        "message": "Adicione no seu app autenticador e digite o código de 6 números que aparecer.",
    }


def _gerar_reserva(cur, usuario_id: int) -> list[str]:
    """Troca os códigos de reserva: os antigos deixam de valer; os novos só são mostrados agora."""
    cur.execute(
        "UPDATE usuario_codigo_reserva SET usado_em = NOW() WHERE usuario_id = %s AND usado_em IS NULL", (usuario_id,)
    )
    codigos = totp.codigos_de_reserva()
    for codigo in codigos:
        cur.execute(
            "INSERT INTO usuario_codigo_reserva (usuario_id, codigo_hash) VALUES (%s, %s)",
            (usuario_id, cripto.indice("codigo_reserva", totp.normalizar_reserva(codigo))),
        )
    return codigos


def confirmar_2fa(sessao: dict, corpo: dict, ip: str | None) -> dict:
    with transacao() as cur:
        linha = _linha_2fa(cur, sessao["usuarioId"])
        if not linha or linha["status"] != "PENDENTE":
            raise ErroApi(400, "Comece a ativação de novo.")
        periodo = totp.conferir(_segredo(linha), corpo.get("code"), int(linha["ultimo_passo"]))
        if periodo is None:
            _auditar(cur, "2FA_CONFIRMAR", sessao, ip, "FALHA")
            raise ErroApi(400, "Código não confere. Confira a hora do celular e tente o código novo.", {"code": "Código inválido."})
        cur.execute(
            "UPDATE usuario_dois_fatores SET status = 'ATIVO', ativado_em = NOW(), ultimo_passo = %s WHERE usuario_id = %s",
            (periodo, sessao["usuarioId"]),
        )
        codigos = _gerar_reserva(cur, sessao["usuarioId"])
        _auditar(cur, "2FA_ATIVADA", sessao, ip)
    return {
        "message": "Autenticação em duas etapas ativada. Guarde os códigos de reserva em lugar seguro.",
        "backupCodes": codigos,
    }


def _conferir_codigo(cur, usuario_id: int, codigo) -> bool:
    """Código do app (6 números) OU um código de reserva (XXXXX-XXXXX, vale uma vez)."""
    linha = _linha_2fa(cur, usuario_id)
    if not linha or linha["status"] != "ATIVO":
        return False
    bruto = texto(codigo).strip()
    if bruto.replace(" ", "").isdigit():
        periodo = totp.conferir(_segredo(linha), bruto, int(linha["ultimo_passo"]))
        if periodo is None:
            return False
        cur.execute("UPDATE usuario_dois_fatores SET ultimo_passo = %s WHERE usuario_id = %s", (periodo, usuario_id))
        return True
    normalizado = totp.normalizar_reserva(bruto)
    if len(normalizado) != 10:
        return False
    cur.execute(
        """UPDATE usuario_codigo_reserva SET usado_em = NOW()
            WHERE usuario_id = %s AND codigo_hash = %s AND usado_em IS NULL""",
        (usuario_id, cripto.indice("codigo_reserva", normalizado)),
    )
    return cur.rowcount == 1


def desativar_2fa(sessao: dict, corpo: dict, ip: str | None) -> dict:
    _exigir_senha(sessao, corpo.get("password"), ip)
    with transacao() as cur:
        if not _conferir_codigo(cur, sessao["usuarioId"], corpo.get("code")):
            _auditar(cur, "2FA_DESATIVAR", sessao, ip, "FALHA")
            raise ErroApi(400, "Código não confere.", {"code": "Código inválido."})
        cur.execute(
            "UPDATE usuario_dois_fatores SET status = 'DESATIVADO', segredo_cifrado = NULL WHERE usuario_id = %s",
            (sessao["usuarioId"],),
        )
        cur.execute(
            "UPDATE usuario_codigo_reserva SET usado_em = NOW() WHERE usuario_id = %s AND usado_em IS NULL",
            (sessao["usuarioId"],),
        )
        _auditar(cur, "2FA_DESATIVADA", sessao, ip)
    return {"message": "Autenticação em duas etapas desativada."}


def novos_codigos(sessao: dict, corpo: dict, ip: str | None) -> dict:
    _exigir_senha(sessao, corpo.get("password"), ip)
    with transacao() as cur:
        if not _conferir_codigo(cur, sessao["usuarioId"], corpo.get("code")):
            raise ErroApi(400, "Código não confere.", {"code": "Código inválido."})
        codigos = _gerar_reserva(cur, sessao["usuarioId"])
        _auditar(cur, "2FA_NOVOS_CODIGOS", sessao, ip)
    return {"message": "Novos códigos de reserva gerados. Os antigos não valem mais.", "backupCodes": codigos}


# ------------------------------------------------------------------ 2FA no login


def exige_2fa(usuario_id: int) -> bool:
    """O login precisa do segundo passo? Sem a migração 019: não (o login continua como antes)."""
    try:
        with transacao() as cur:
            linha = _linha_2fa(cur, usuario_id)
    except Exception as erro:
        if _falta_migracao(erro):
            return False
        raise
    return bool(linha) and linha["status"] == "ATIVO"


def criar_desafio(usuario_id: int, ip: str | None) -> str:
    desafio = secrets.token_urlsafe(32)
    with transacao() as cur:
        cur.execute(
            """INSERT INTO login_desafio (usuario_id, desafio_hash, expira_em, ip)
               VALUES (%s, %s, DATE_ADD(NOW(), INTERVAL %s MINUTE), %s)""",
            (usuario_id, cripto.indice("login_desafio", desafio), DESAFIO_MINUTOS, ip),
        )
    return desafio


def concluir_desafio(corpo: dict, ip: str | None) -> int:
    """Confere o desafio + código. Devolve o id do usuário (o login termina em servicos)."""
    desafio = texto(corpo.get("challenge"))
    if not desafio or len(desafio) > 100:
        raise ErroApi(400, "Faça login de novo.")
    with transacao() as cur:
        cur.execute(
            """SELECT id, usuario_id, tentativas FROM login_desafio
                WHERE desafio_hash = %s AND usado_em IS NULL AND expira_em > NOW() FOR UPDATE""",
            (cripto.indice("login_desafio", desafio),),
        )
        linha = cur.fetchone()
        if not linha or int(linha["tentativas"]) >= DESAFIO_TENTATIVAS:
            raise ErroApi(401, "O tempo para digitar o código acabou. Faça login de novo.")
        if not _conferir_codigo(cur, int(linha["usuario_id"]), corpo.get("code")):
            cur.execute("UPDATE login_desafio SET tentativas = tentativas + 1 WHERE id = %s", (linha["id"],))
            restantes = DESAFIO_TENTATIVAS - int(linha["tentativas"]) - 1
            raise ErroApi(400, f"Código não confere. {restantes} tentativa(s) restante(s).", {"code": "Código inválido."})
        cur.execute("UPDATE login_desafio SET usado_em = NOW() WHERE id = %s", (linha["id"],))
    return int(linha["usuario_id"])


# ------------------------------------------------------------------ trocar senha


def trocar_senha(sessao: dict, corpo: dict, ip: str | None) -> dict:
    atual, nova, confirmacao = corpo.get("currentPassword"), corpo.get("newPassword"), corpo.get("confirmPassword")
    erros = {}
    if not senha_valida(nova):
        erros["newPassword"] = "A senha deve ter 8–64 caracteres, com maiúscula, minúscula, número e caractere especial."
    elif nova != confirmacao:
        erros["confirmPassword"] = "As senhas não são iguais."
    elif nova == atual:
        erros["newPassword"] = "A nova senha precisa ser diferente da atual."
    if erros:
        raise ErroApi(400, "Verifique os dados informados.", erros)
    _exigir_senha(sessao, atual, ip)
    novo_hash = cripto.gerar_hash_senha(nova)
    with transacao() as cur:
        repo.atualizar_senha_hash(cur, sessao["usuarioId"], novo_hash)
        # Os OUTROS aparelhos saem; este continua conectado.
        cur.execute(
            """UPDATE sessao SET status = 'ENCERRADA', encerrado_em = NOW()
                WHERE cliente_id = %s AND status = 'ATIVA' AND id <> %s""",
            (sessao["clienteId"], sessao["sessaoId"]),
        )
        desconectados = cur.rowcount
        _auditar(cur, "SENHA_TROCADA", sessao, ip)
    return {"message": f"Senha trocada. {desconectados} outro(s) aparelho(s) foram desconectados." if desconectados else "Senha trocada."}


# ------------------------------------------------------------------ aparelhos conectados


def _mascarar_ip(ip: str | None) -> str:
    if not ip:
        return "desconhecido"
    if ":" in ip:
        return ip.split(":")[0] + ":…"
    partes = ip.split(".")
    return ".".join(partes[:3] + ["***"]) if len(partes) == 4 else ip


def sessoes(sessao: dict) -> dict:
    with transacao() as cur:
        try:
            cur.execute(
                """SELECT id, criado_em, ultimo_uso, ip, expiracao FROM sessao
                    WHERE cliente_id = %s AND status = 'ATIVA' AND expiracao > NOW() ORDER BY id DESC LIMIT 20""",
                (sessao["clienteId"],),
            )
        except Exception as erro:
            if not _falta_migracao(erro):
                raise
            cur.execute(
                """SELECT id, criado_em, NULL AS ultimo_uso, NULL AS ip, expiracao FROM sessao
                    WHERE cliente_id = %s AND status = 'ATIVA' AND expiracao > NOW() ORDER BY id DESC LIMIT 20""",
                (sessao["clienteId"],),
            )
        linhas = cur.fetchall()
    fmt = lambda d: d.strftime("%Y-%m-%dT%H:%M:%S") if d else None  # noqa: E731
    return {
        "sessions": [
            {
                "id": int(l["id"]),
                "current": int(l["id"]) == sessao["sessaoId"],
                "startedAt": fmt(l["criado_em"]),
                "lastUse": fmt(l["ultimo_uso"]),
                "ip": _mascarar_ip(l["ip"]),
                "expiresAt": fmt(l["expiracao"]),
            }
            for l in linhas
        ]
    }


def encerrar_sessao(sessao: dict, sessao_id: int, ip: str | None) -> dict:
    if sessao_id == sessao["sessaoId"]:
        raise ErroApi(400, "Para sair deste aparelho, use \"Sair da conta\".")
    with transacao() as cur:
        cur.execute(
            """UPDATE sessao SET status = 'ENCERRADA', encerrado_em = NOW()
                WHERE id = %s AND cliente_id = %s AND status = 'ATIVA'""",
            (sessao_id, sessao["clienteId"]),
        )
        if cur.rowcount != 1:
            raise ErroApi(404, "Aparelho não encontrado.")
        _auditar(cur, "SESSAO_ENCERRADA_PELO_USUARIO", sessao, ip)
    return {"message": "Aparelho desconectado."}


def encerrar_outras(sessao: dict, ip: str | None) -> dict:
    with transacao() as cur:
        cur.execute(
            """UPDATE sessao SET status = 'ENCERRADA', encerrado_em = NOW()
                WHERE cliente_id = %s AND status = 'ATIVA' AND id <> %s""",
            (sessao["clienteId"], sessao["sessaoId"]),
        )
        quantos = cur.rowcount
        _auditar(cur, "SESSOES_ENCERRADAS", sessao, ip)
    return {"message": f"{quantos} aparelho(s) desconectado(s)." if quantos else "Nenhum outro aparelho conectado."}


# ------------------------------------------------------------------ e-mail e telefone


def alterar_contato(sessao: dict, corpo: dict, ip: str | None) -> dict:
    email = texto(corpo.get("email")).strip().lower()
    telefone = somente_numeros(corpo.get("phone"))
    erros = {}
    if not email_valido(email):
        erros["email"] = "Informe um e-mail válido."
    if not telefone_valido(telefone):
        erros["phone"] = "Informe um telefone válido."
    if erros:
        raise ErroApi(400, "Verifique os dados informados.", erros)
    _exigir_senha(sessao, corpo.get("password"), ip)
    cifrados, indices = cripto.proteger({"email": email, "telefone": telefone}, indexar=["email"])
    with transacao() as cur:
        cur.execute("SELECT id FROM cliente WHERE email_hash = %s AND id <> %s", (indices["email"], sessao["clienteId"]))
        if cur.fetchone():
            raise ErroApi(400, "Este e-mail já é usado em outra conta.", {"email": "E-mail já cadastrado."})
        cur.execute(
            "UPDATE cliente SET email_hash = %s, email_cifrado = %s, telefone_cifrado = %s WHERE id = %s",
            (indices["email"], cifrados["email"], cifrados["telefone"], sessao["clienteId"]),
        )
        _auditar(cur, "CONTATO_ALTERADO", sessao, ip)
    return {"message": "E-mail e telefone atualizados."}
