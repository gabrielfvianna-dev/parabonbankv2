"""Geração de tokens de sessão e cálculo do hash guardado no banco."""

import hashlib
import re
import secrets

# 32 bytes aleatórios em base64url, sem preenchimento = 43 caracteres.
_FORMATO_TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")


def gerar() -> tuple[str, str]:
    """Retorna (token, token_hash). O token vai para o app; o hash vai para o banco."""
    token = secrets.token_urlsafe(32)
    return token, calcular_hash(token)


def formato_valido(token: str) -> bool:
    return bool(_FORMATO_TOKEN.fullmatch(token))


def calcular_hash(token: str) -> str:
    """SHA-256 em hexadecimal. Compatível com a coluna sessao.token_hash."""
    return hashlib.sha256(token.encode("ascii")).hexdigest()
