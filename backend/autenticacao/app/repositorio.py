"""Único arquivo com SQL do serviço de autenticação.

CPF, e-mail e telefone ficam cifrados (colunas *_cifrado) e são buscados
pelo índice cego (colunas *_hash). Ver database/001_seguranca_estrutura.sql.
Todos os valores vão como parâmetro (%s): sem SQL Injection.
"""

import secrets

import pymysql

# Colunas de cliente usadas pela aplicação (sem SELECT *).
_COLUNAS_CLIENTE = """cl.id, cl.tipo_pessoa, cl.nome_completo, cl.nome_social, cl.data_nascimento, cl.status,
                      cl.data_cadastro, cl.ultimo_acesso,
                      cl.cpf_cifrado, cl.cnpj_cifrado, cl.email_cifrado, cl.telefone_cifrado"""

# Coluna de busca no login, escolhida pelo servidor (nunca pelo texto do usuário).
_COLUNA_LOGIN = {"email": "cl.email_hash", "cpf": "cl.cpf_hash", "cnpj": "cl.cnpj_hash"}

# ---------------------------------------------------------------- cliente


def buscar_duplicados(cur, documento_hash: str, email_hash: str) -> list[dict]:
    """CPF ou CNPJ (o índice de um nunca bate com o do outro) ou e-mail já usados."""
    cur.execute(
        "SELECT id FROM cliente WHERE cpf_hash = %s OR cnpj_hash = %s OR email_hash = %s",
        (documento_hash, documento_hash, email_hash),
    )
    return cur.fetchall()


def inserir_cliente(cur, dados: dict) -> int:
    """PF grava CPF (e deixa CNPJ vazio); PJ grava CNPJ (e deixa CPF vazio)."""
    cur.execute(
        """INSERT INTO cliente (tipo_pessoa, nome_completo, nome_social, data_nascimento,
                                cpf_hash, cpf_cifrado, cnpj_hash, cnpj_cifrado,
                                email_hash, email_cifrado, telefone_cifrado)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (dados["tipo_pessoa"], dados["nome"], dados.get("nome_social"), dados["nascimento"],
         dados.get("cpf_hash"), dados.get("cpf_cifrado"), dados.get("cnpj_hash"), dados.get("cnpj_cifrado"),
         dados["email_hash"], dados["email_cifrado"], dados["telefone_cifrado"]),
    )
    return cur.lastrowid


def buscar_cliente(cur, cliente_id: int) -> dict:
    cur.execute(f"SELECT {_COLUNAS_CLIENTE} FROM cliente cl WHERE cl.id = %s", (cliente_id,))
    return cur.fetchone()


def atualizar_ultimo_acesso(cur, cliente_id: int) -> None:
    cur.execute("UPDATE cliente SET ultimo_acesso = NOW() WHERE id = %s", (cliente_id,))


# ---------------------------------------------------------- usuario_acesso


def inserir_usuario(cur, cliente_id: int, senha_hash: str) -> int:
    cur.execute(
        "INSERT INTO usuario_acesso (cliente_id, senha_hash) VALUES (%s, %s)",
        (cliente_id, senha_hash),
    )
    return cur.lastrowid


def buscar_para_login(cur, tipo: str, indice: str) -> dict | None:
    """tipo: "email", "cpf" ou "cnpj"."""
    coluna = _COLUNA_LOGIN[tipo]
    cur.execute(
        f"""SELECT {_COLUNAS_CLIENTE}, ua.id AS usuario_id, ua.senha_hash, ua.status AS usuario_status,
                   (ua.bloqueado_ate IS NOT NULL AND ua.bloqueado_ate > NOW()) AS bloqueado
              FROM cliente cl
              JOIN usuario_acesso ua ON ua.cliente_id = cl.id
             WHERE {coluna} = %s""",
        (indice,),
    )
    return cur.fetchone()


def buscar_usuario(cur, usuario_id: int) -> dict | None:
    cur.execute(
        """SELECT id, cliente_id, senha_hash, status,
                  (bloqueado_ate IS NOT NULL AND bloqueado_ate > NOW()) AS bloqueado
             FROM usuario_acesso WHERE id = %s""",
        (usuario_id,),
    )
    return cur.fetchone()


def registrar_senha_errada(cur, usuario_id: int, max_tentativas: int, bloqueio_minutos: int) -> bool:
    """Soma uma tentativa. Ao atingir o limite bloqueia e zera o contador. True se bloqueou agora."""
    cur.execute(
        "UPDATE usuario_acesso SET tentativas_login = tentativas_login + 1 WHERE id = %s",
        (usuario_id,),
    )
    cur.execute(
        """UPDATE usuario_acesso
              SET bloqueado_ate = DATE_ADD(NOW(), INTERVAL %s MINUTE), tentativas_login = 0
            WHERE id = %s AND tentativas_login >= %s""",
        (bloqueio_minutos, usuario_id, max_tentativas),
    )
    return cur.rowcount > 0


def limpar_tentativas(cur, usuario_id: int) -> None:
    cur.execute(
        "UPDATE usuario_acesso SET tentativas_login = 0, bloqueado_ate = NULL WHERE id = %s",
        (usuario_id,),
    )


def registrar_login(cur, usuario_id: int) -> None:
    cur.execute("UPDATE usuario_acesso SET ultimo_login = NOW() WHERE id = %s", (usuario_id,))


def atualizar_senha_hash(cur, usuario_id: int, senha_hash: str) -> None:
    cur.execute("UPDATE usuario_acesso SET senha_hash = %s WHERE id = %s", (senha_hash, usuario_id))


# ------------------------------------------------------------------ sessao
# Uma linha de sessao = uma família de refresh tokens.
# token_hash guarda o hash do jti do refresh token ATUAL; a cada renovação ele é trocado.


def inserir_sessao(cur, cliente_id: int, refresh_hash: str, minutos: int, ip: str | None = None) -> dict:
    # Guarda o IP (tela "Aparelhos conectados"). Antes da migração 019 a coluna não existe: grava sem ela.
    try:
        cur.execute(
            """INSERT INTO sessao (cliente_id, token_hash, ip, ultimo_uso, expiracao)
               VALUES (%s, %s, %s, NOW(), DATE_ADD(NOW(), INTERVAL %s MINUTE))""",
            (cliente_id, refresh_hash, (ip or "")[:45] or None, minutos),
        )
    except pymysql.err.OperationalError as erro:
        if erro.args[0] != 1054:  # 1054 = coluna não existe
            raise
        cur.execute(
            """INSERT INTO sessao (cliente_id, token_hash, expiracao)
               VALUES (%s, %s, DATE_ADD(NOW(), INTERVAL %s MINUTE))""",
            (cliente_id, refresh_hash, minutos),
        )
    cur.execute(
        "SELECT id, TIMESTAMPDIFF(SECOND, NOW(), expiracao) AS segundos_restantes FROM sessao WHERE id = %s",
        (cur.lastrowid,),
    )
    return cur.fetchone()


def marcar_uso_sessao(sessao_id: int, ip: str | None) -> None:
    """Atualiza "último uso" e IP da sessão. Falhar aqui nunca derruba a renovação."""
    from app.banco import transacao  # aqui para não criar ciclo na carga

    try:
        with transacao() as cur:
            cur.execute(
                "UPDATE sessao SET ultimo_uso = NOW(), ip = COALESCE(%s, ip) WHERE id = %s",
                ((ip or "")[:45] or None, sessao_id),
            )
    except pymysql.err.MySQLError:
        pass


def buscar_sessao(cur, sessao_id: int) -> dict | None:
    cur.execute(
        """SELECT s.id AS sessao_id, s.cliente_id, s.token_hash, s.status,
                  (s.expiracao <= NOW()) AS expirada,
                  TIMESTAMPDIFF(SECOND, NOW(), s.expiracao) AS segundos_restantes,
                  cl.status AS cliente_status, ua.id AS usuario_id, ua.status AS usuario_status
             FROM sessao s
             JOIN cliente cl ON cl.id = s.cliente_id
             JOIN usuario_acesso ua ON ua.cliente_id = cl.id
            WHERE s.id = %s""",
        (sessao_id,),
    )
    return cur.fetchone()


def trocar_refresh(cur, sessao_id: int, hash_atual: str, hash_novo: str) -> bool:
    """Troca o refresh token só se o atual ainda for o válido (evita uso duplo simultâneo)."""
    cur.execute(
        """UPDATE sessao SET token_hash = %s
            WHERE id = %s AND token_hash = %s AND status = 'ATIVA' AND expiracao > NOW()""",
        (hash_novo, sessao_id, hash_atual),
    )
    return cur.rowcount > 0


def expirar_sessao(cur, sessao_id: int) -> None:
    cur.execute("UPDATE sessao SET status = 'EXPIRADA' WHERE id = %s AND status = 'ATIVA'", (sessao_id,))


def encerrar_sessoes_do_cliente(cur, cliente_id: int) -> int:
    """Derruba todas as sessões abertas do cliente (ex.: depois de trocar a senha)."""
    cur.execute(
        "UPDATE sessao SET status = 'ENCERRADA', encerrado_em = NOW() WHERE cliente_id = %s AND status = 'ATIVA'",
        (cliente_id,),
    )
    return cur.rowcount


def encerrar_sessao(cur, sessao_id: int) -> None:
    cur.execute(
        "UPDATE sessao SET status = 'ENCERRADA', encerrado_em = NOW() WHERE id = %s AND status = 'ATIVA'",
        (sessao_id,),
    )


# ------------------------------------------------------------------- conta


def buscar_agencia_padrao(cur, codigo_banco: str, codigo_agencia: str) -> int:
    cur.execute(
        """SELECT a.id FROM agencia a JOIN banco b ON b.id = a.banco_id
            WHERE b.codigo_banco = %s AND a.codigo_agencia = %s
              AND a.status = 'ATIVA' AND b.status = 'ATIVO'""",
        (codigo_banco, codigo_agencia),
    )
    linha = cur.fetchone()
    if not linha:
        raise RuntimeError(
            f"Agência {codigo_agencia} do banco {codigo_banco} não encontrada. "
            "Confira BANCO_CODIGO e AGENCIA_CODIGO no .env."
        )
    return linha["id"]


def _digito_conta(numero: str) -> str:
    """Dígito verificador módulo 11."""
    soma, peso = 0, 2
    for algarismo in reversed(numero):
        soma += int(algarismo) * peso
        peso = 2 if peso == 9 else peso + 1
    resto = 11 - (soma % 11)
    return "0" if resto >= 10 else str(resto)


def abrir_conta(cur, agencia_id: int, tipo_conta: str = "DIGITAL") -> int:
    """Abre conta (DIGITAL para pessoa, EMPRESARIAL para empresa) com número aleatório de 8 dígitos."""
    if tipo_conta not in ("DIGITAL", "EMPRESARIAL"):
        raise ValueError("Tipo de conta inválido.")
    for _ in range(10):
        numero = str(secrets.randbelow(90_000_000) + 10_000_000)
        cur.execute(
            "SELECT id FROM conta WHERE agencia_id = %s AND numero_conta = %s", (agencia_id, numero)
        )
        if cur.fetchone():
            continue
        cur.execute(
            """INSERT INTO conta (agencia_id, numero_conta, digito, tipo_conta)
               VALUES (%s, %s, %s, %s)""",
            (agencia_id, numero, _digito_conta(numero), tipo_conta),
        )
        return cur.lastrowid
    raise RuntimeError("Não foi possível gerar um número de conta livre.")


def inserir_titularidade(cur, conta_id: int, cliente_id: int) -> None:
    cur.execute(
        "INSERT INTO titularidade (conta_id, cliente_id, tipo_titular) VALUES (%s, %s, 'TITULAR')",
        (conta_id, cliente_id),
    )


def buscar_conta_principal(cur, cliente_id: int) -> dict | None:
    cur.execute(
        """SELECT c.*, a.codigo_agencia, a.digito AS digito_agencia, b.codigo_banco, t.tipo_titular
             FROM conta c
             JOIN agencia a ON a.id = c.agencia_id
             JOIN banco b ON b.id = a.banco_id
             JOIN titularidade t ON t.conta_id = c.id
            WHERE t.cliente_id = %s AND t.data_fim IS NULL
            ORDER BY t.tipo_titular = 'TITULAR' DESC, c.id
            LIMIT 1""",
        (cliente_id,),
    )
    return cur.fetchone()


# --------------------------------------------------------------- auditoria


def registrar_auditoria(cur, *, acao: str, entidade: str, resultado: str, cliente_id=None,
                        usuario_id=None, entidade_id=None, ip=None) -> None:
    cur.execute(
        """INSERT INTO auditoria (cliente_id, usuario_id, acao, entidade, entidade_id, ip, resultado)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""",
        (cliente_id, usuario_id, acao, entidade, entidade_id, (ip or "")[:45] or None, resultado),
    )
