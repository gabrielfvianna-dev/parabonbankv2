"""Assinatura e verificação de JWT com EdDSA (Ed25519).

Somente este serviço conhece a chave privada. O algoritmo é fixo na
verificação, o que impede ataques de troca de algoritmo ("alg": "none" ou HS256).
"""

import hashlib
import secrets
import time
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from app import config
from app.servicos import token as token_servico

ALGORITMO = "EdDSA"
TIPOS = ("access", "refresh")
TOLERANCIA_RELOGIO_SEGUNDOS = 30
_OBRIGATORIAS = ["exp", "iat", "nbf", "sub", "jti", "iss", "aud"]

_privada: Ed25519PrivateKey | None = None
_kid_atual = ""
_publicas: dict[str, Ed25519PublicKey] = {}


class TokenInvalido(Exception):
    def __init__(self, motivo: str):
        super().__init__(motivo)
        self.motivo = motivo  # "expirado" ou "invalido"


def _kid(publica: Ed25519PublicKey) -> str:
    bruta = publica.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return hashlib.sha256(bruta).hexdigest()[:16]


def carregar_chaves() -> None:
    """Lê a chave privada atual e as públicas antigas (rotação)."""
    global _privada, _kid_atual
    privada = serialization.load_pem_private_key(Path(config.JWT_CHAVE_PRIVADA).read_bytes(), password=None)
    if not isinstance(privada, Ed25519PrivateKey):
        raise RuntimeError("A chave JWT deve ser Ed25519.")
    publicas = {}
    for caminho in config.JWT_CHAVES_ANTERIORES:
        antiga = serialization.load_pem_public_key(Path(caminho).read_bytes())
        if not isinstance(antiga, Ed25519PublicKey):
            raise RuntimeError(f"A chave pública {caminho} deve ser Ed25519.")
        publicas[_kid(antiga)] = antiga
    _privada = privada
    _kid_atual = _kid(privada.public_key())
    publicas[_kid_atual] = privada.public_key()
    _publicas.clear()
    _publicas.update(publicas)


def assinar(cliente_id: int, sessao_id: int, tipo: str, ttl_segundos: int, jti: str | None = None) -> dict:
    if _privada is None:
        carregar_chaves()
    limite = config.JWT_ACCESS_MAX_SEGUNDOS if tipo == "access" else config.JWT_REFRESH_MAX_SEGUNDOS
    ttl = min(ttl_segundos, limite)
    jti = jti or secrets.token_urlsafe(32)
    agora = int(time.time())
    claims = {
        "iss": config.JWT_EMISSOR,
        "aud": config.JWT_PUBLICO,
        "sub": str(cliente_id),
        "sid": sessao_id,
        "typ": tipo,
        "jti": jti,
        "iat": agora,
        "nbf": agora,
        "exp": agora + ttl,
    }
    assinado = jwt.encode(claims, _privada, algorithm=ALGORITMO, headers={"kid": _kid_atual})
    return {"token": assinado, "jti": jti, "jtiHash": token_servico.calcular_hash(jti), "expiraEm": agora + ttl}


def verificar(token: str, tipo: str) -> dict:
    """Retorna as claims e o hash do jti. Lança TokenInvalido."""
    if _privada is None:
        carregar_chaves()
    try:
        cabecalho = jwt.get_unverified_header(token)
        chave = _publicas.get(cabecalho.get("kid", ""))
        if chave is None or cabecalho.get("alg") != ALGORITMO:
            raise TokenInvalido("invalido")
        claims = jwt.decode(
            token,
            chave,
            algorithms=[ALGORITMO],
            audience=config.JWT_PUBLICO,
            issuer=config.JWT_EMISSOR,
            leeway=TOLERANCIA_RELOGIO_SEGUNDOS,
            options={"require": _OBRIGATORIAS},
        )
    except jwt.ExpiredSignatureError as erro:
        raise TokenInvalido("expirado") from erro
    except jwt.InvalidTokenError as erro:
        raise TokenInvalido("invalido") from erro

    if (
        claims.get("typ") != tipo
        or not isinstance(claims.get("sid"), int)
        or not str(claims["sub"]).isdigit()
        or not token_servico.formato_valido(claims["jti"])
    ):
        raise TokenInvalido("invalido")

    return {
        "clienteId": int(claims["sub"]),
        "sessaoId": claims["sid"],
        "jtiHash": token_servico.calcular_hash(claims["jti"]),
        "expiraEm": claims["exp"],
    }
