"""Hash e verificação de senhas com Argon2id."""

import bcrypt
from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app import config

_hasher = PasswordHasher(
    time_cost=config.ARGON2_TEMPO,
    memory_cost=config.ARGON2_MEMORIA_KIB,
    parallelism=config.ARGON2_PARALELISMO,
    type=Type.ID,
)

# Usado quando o usuário não existe, para o tempo de resposta ser igual
# ao de um usuário real (não revela se o e-mail/CPF está cadastrado).
_HASH_FALSO = _hasher.hash("parabon-hash-falso")

_PREFIXOS_BCRYPT = ("$2a$", "$2b$", "$2y$")


def gerar_hash(senha: str) -> str:
    return _hasher.hash(senha)


def verificar(senha: str, hash_armazenado: str | None) -> tuple[bool, str | None]:
    """Retorna (senha_valida, novo_hash).

    novo_hash vem preenchido quando a senha está correta, mas o hash gravado
    é bcrypt (backend anterior) ou usa parâmetros antigos. Assim quem chama
    atualiza o banco sem precisar de uma segunda requisição.
    """
    if not hash_armazenado:
        _verificar_argon2(senha, _HASH_FALSO)
        return False, None

    if hash_armazenado.startswith(_PREFIXOS_BCRYPT):
        valida = _verificar_bcrypt(senha, hash_armazenado)
        return valida, (gerar_hash(senha) if valida else None)

    if not _verificar_argon2(senha, hash_armazenado):
        return False, None
    if _hasher.check_needs_rehash(hash_armazenado):
        return True, gerar_hash(senha)
    return True, None


def _verificar_argon2(senha: str, hash_armazenado: str) -> bool:
    try:
        return _hasher.verify(hash_armazenado, senha)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def _verificar_bcrypt(senha: str, hash_armazenado: str) -> bool:
    senha_bytes = senha.encode("utf-8")
    if len(senha_bytes) > 72:
        return False
    try:
        return bcrypt.checkpw(senha_bytes, hash_armazenado.encode("utf-8"))
    except ValueError:
        return False
