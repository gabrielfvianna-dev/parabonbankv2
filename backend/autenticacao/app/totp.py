"""Código de 6 dígitos que muda a cada 30 segundos (TOTP, RFC 6238), o mesmo dos apps autenticadores.

Como funciona: o banco e o app autenticador guardam o mesmo segredo. A cada 30 s, os dois calculam
HMAC-SHA1(segredo, número do período) e tiram 6 dígitos dele. Se o número bater, é a pessoa.
- Aceitamos o período atual e 1 para trás/para frente (relógio do celular um pouco adiantado/atrasado).
- O mesmo período nunca vale duas vezes (quem chama guarda o último usado).
- Códigos de reserva: 8 códigos de 10 caracteres, para quando a pessoa perder o celular.
Tudo com o gerador seguro do sistema (secrets) e comparação em tempo constante.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

PERIODO = 30
DIGITOS = 6
JANELA = 1  # períodos aceitos antes e depois do atual
EMISSOR = "Parabon Bank"
_ALFABETO_RESERVA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # sem 0/O e 1/I/L, que se confundem


def novo_segredo() -> str:
    """20 bytes aleatórios em base32 (o formato que os apps autenticadores leem)."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _bytes_do_segredo(segredo: str) -> bytes:
    limpo = segredo.replace(" ", "").upper()
    return base64.b32decode(limpo + "=" * (-len(limpo) % 8))


def codigo_do_periodo(segredo: str, periodo: int) -> str:
    resumo = hmac.new(_bytes_do_segredo(segredo), struct.pack(">Q", periodo), hashlib.sha1).digest()
    deslocamento = resumo[-1] & 0x0F
    numero = struct.unpack(">I", resumo[deslocamento:deslocamento + 4])[0] & 0x7FFFFFFF
    return str(numero % (10 ** DIGITOS)).zfill(DIGITOS)


def periodo_atual(agora: float | None = None) -> int:
    return int((time.time() if agora is None else agora) // PERIODO)


def conferir(segredo: str, codigo: str, ultimo_periodo_usado: int, agora: float | None = None) -> int | None:
    """Devolve o período que bateu (para guardar e não aceitar de novo) ou None."""
    codigo = str(codigo or "").strip().replace(" ", "")
    if len(codigo) != DIGITOS or not codigo.isdigit():
        return None
    atual = periodo_atual(agora)
    for periodo in range(atual - JANELA, atual + JANELA + 1):
        if periodo <= ultimo_periodo_usado:
            continue  # já usado: anti-repetição
        if hmac.compare_digest(codigo_do_periodo(segredo, periodo), codigo):
            return periodo
    return None


def link_do_app(segredo: str, conta: str) -> str:
    """otpauth://... : abre direto no app autenticador do celular."""
    rotulo = quote(f"{EMISSOR}:{conta}")
    return f"otpauth://totp/{rotulo}?secret={segredo}&issuer={quote(EMISSOR)}&algorithm=SHA1&digits={DIGITOS}&period={PERIODO}"


def codigos_de_reserva(quantidade: int = 8) -> list[str]:
    """Códigos no formato XXXXX-XXXXX."""
    codigos = []
    for _ in range(quantidade):
        bruto = "".join(secrets.choice(_ALFABETO_RESERVA) for _ in range(10))
        codigos.append(f"{bruto[:5]}-{bruto[5:]}")
    return codigos


def normalizar_reserva(codigo: str) -> str:
    return str(codigo or "").strip().upper().replace("-", "").replace(" ", "")
