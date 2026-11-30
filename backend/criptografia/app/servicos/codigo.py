"""Códigos numéricos de uso único (ex.: o código de 6 dígitos do "Esqueci minha senha").

- O código é sorteado com o gerador seguro do sistema (secrets).
- Quem guarda o pedido recebe só a assinatura: HMAC-SHA256 com a chave de índice, amarrada
  a um contexto (ex.: o índice do CPF). Assim um código vale apenas para aquela conta,
  e quem ler a memória do serviço de autenticação não descobre o número.
- A conferência é feita aqui, em tempo constante.
"""

import hmac
import secrets

from app.servicos import dados

_CAMPO = "codigo_uso_unico"


def _assinar(contexto: str, codigo: str) -> str:
    # Reaproveita o HMAC do índice cego, com um nome de campo só para códigos.
    return dados.indice(_CAMPO, f"{contexto}\x00{codigo}")


def gerar(contexto: str, digitos: int = 6) -> tuple[str, str]:
    codigo = f"{secrets.randbelow(10 ** digitos):0{digitos}d}"
    return codigo, _assinar(contexto, codigo)


def conferir(contexto: str, codigo: str, assinatura: str) -> bool:
    return hmac.compare_digest(_assinar(contexto, codigo), assinatura)
