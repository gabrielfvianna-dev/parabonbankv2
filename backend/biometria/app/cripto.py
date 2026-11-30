"""Conversa com o serviço de criptografia: cifra e abre a assinatura do rosto.

A assinatura (128 números) é um dado BIOMÉTRICO: sensível pela LGPD (art. 5º, II e art. 11).
Ela só existe aberta na memória deste serviço, por alguns milissegundos. Para guardar, vai cifrada
(AES-256-GCM, campo "biometria_facial") com uma impressão digital (HMAC) que prova que não foi trocada.
"""

import httpx

from app import config

_CAMPO = "biometria_facial"


class CriptoIndisponivel(Exception):
    pass


async def _postar(caminho: str, corpo: dict) -> dict:
    try:
        async with httpx.AsyncClient(timeout=8.0) as cliente:
            resposta = await cliente.post(
                f"{config.CRIPTO_URL}{caminho}", json=corpo, headers={"x-chave-interna": config.CRIPTO_CHAVE_INTERNA}
            )
    except httpx.HTTPError as erro:
        raise CriptoIndisponivel() from erro
    if resposta.status_code != 200:
        raise CriptoIndisponivel()
    return resposta.json()


async def cifrar(texto: str) -> tuple[str, str]:
    """Devolve (cifrado, impressão digital)."""
    r = await _postar("/interno/dados/proteger-documento", {"campo": _CAMPO, "valor": texto})
    return r["cifrado"], r["impressaoDigital"]


async def abrir(cifrado: str, impressao: str) -> str:
    """Abre e confere a impressão digital (assinatura trocada no banco = recusa)."""
    r = await _postar("/interno/dados/abrir-documento", {"campo": _CAMPO, "cifrado": cifrado})
    texto = r["valor"]
    conferida = await _postar("/interno/dados/proteger-documento", {"campo": _CAMPO, "valor": texto})
    if conferida["impressaoDigital"] != impressao:
        raise ValueError("assinatura do rosto não confere com a impressão digital")
    return texto
