"""Cliente do serviço de criptografia (serviço pai).

Este é o único ponto do serviço de autenticação que lida com hash, token e JWT.
Nenhum algoritmo de criptografia é implementado aqui.
"""

import httpx

from app import config
from app.erros import ErroApi

# Cliente reaproveitado entre requisições (mantém a conexão aberta).
_cliente = httpx.Client(
    base_url=config.CRIPTO_URL,
    headers={"X-Chave-Interna": config.CRIPTO_CHAVE},
    timeout=config.CRIPTO_TIMEOUT_SEGUNDOS,
)

INDISPONIVEL = (503, "Serviço temporariamente indisponível.")


class TokenRecusado(Exception):
    def __init__(self, motivo: str):
        super().__init__(motivo)
        self.motivo = motivo  # "expirado" ou "invalido"


def _post(caminho: str, corpo: dict | None = None) -> httpx.Response:
    try:
        return _cliente.post(caminho, json=corpo or {})
    except httpx.HTTPError as erro:
        raise ErroApi(*INDISPONIVEL) from erro


def _json(resposta: httpx.Response) -> dict:
    if resposta.status_code != 200:
        raise ErroApi(*INDISPONIVEL)
    return resposta.json()


def gerar_hash_senha(senha: str) -> str:
    return _json(_post("/interno/senha/hash", {"senha": senha}))["hash"]


def verificar_senha(senha: str, hash_armazenado: str | None) -> tuple[bool, str | None]:
    """Retorna (valida, novo_hash). novo_hash != None indica que o banco deve ser atualizado."""
    resposta = _json(_post("/interno/senha/verificar", {"senha": senha, "hash": hash_armazenado}))
    return resposta["valida"], resposta["novoHash"]


def gerar_identificador() -> tuple[str, str]:
    """Identificador aleatório de 256 bits e seu hash (usado como jti do refresh token)."""
    resposta = _json(_post("/interno/token/gerar"))
    return resposta["token"], resposta["tokenHash"]


def assinar_jwt(cliente_id: int, sessao_id: int, tipo: str, ttl_segundos: int, jti: str | None = None) -> dict:
    corpo = {"clienteId": cliente_id, "sessaoId": sessao_id, "tipo": tipo, "ttlSegundos": ttl_segundos}
    if jti:
        corpo["jti"] = jti
    return _json(_post("/interno/jwt/assinar", corpo))


def proteger(campos: dict[str, str], indexar: list[str]) -> tuple[dict, dict]:
    """Cifra os campos (AES-256-GCM). Retorna (cifrados, indices) — índices só dos campos em indexar."""
    resposta = _json(_post("/interno/dados/proteger", {"campos": campos, "indexar": indexar}))
    return resposta["cifrados"], resposta["indices"]


def abrir(campos: dict[str, str]) -> dict[str, str]:
    """Decifra os campos. Dado adulterado ou chave errada vira erro 500 genérico."""
    resposta = _post("/interno/dados/abrir", {"campos": campos})
    if resposta.status_code == 422:
        raise RuntimeError("Dado cifrado não pôde ser aberto.")
    return _json(resposta)["valores"]


def indice(campo: str, valor: str) -> str:
    return _json(_post("/interno/dados/indice", {"campos": {campo: valor}}))["indices"][campo]


def gerar_codigo(contexto: str) -> tuple[str, str]:
    """Código de 6 dígitos e sua assinatura (amarrada ao contexto). Guarde só a assinatura."""
    resposta = _json(_post("/interno/codigo/gerar", {"contexto": contexto}))
    return resposta["codigo"], resposta["assinatura"]


def conferir_codigo(contexto: str, codigo: str, assinatura: str) -> bool:
    resposta = _json(_post("/interno/codigo/conferir", {"contexto": contexto, "codigo": codigo, "assinatura": assinatura}))
    return bool(resposta["valido"])


def verificar_jwt(token: str, tipo: str) -> dict:
    """Retorna {clienteId, sessaoId, jtiHash, expiraEm}. Lança TokenRecusado."""
    if not token or len(token) > 2048:
        raise TokenRecusado("invalido")
    resposta = _post("/interno/jwt/verificar", {"token": token, "tipo": tipo})
    if resposta.status_code == 401:
        raise TokenRecusado(resposta.json().get("motivo", "invalido"))
    return _json(resposta)
