"""Configuração do serviço de criptografia, lida das variáveis de ambiente."""

import os
from pathlib import Path

HOSTS_LOOPBACK = {"127.0.0.1", "::1"}


def _carregar_env() -> None:
    """Carrega o arquivo .env da pasta do serviço, sem sobrescrever variáveis já definidas."""
    caminho = Path(__file__).resolve().parent.parent / ".env"
    if not caminho.is_file():
        return
    for linha in caminho.read_text(encoding="utf-8").splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("#") or "=" not in linha:
            continue
        nome, valor = linha.split("=", 1)
        os.environ.setdefault(nome.strip(), valor.strip())


def _inteiro(nome: str, padrao: int) -> int:
    valor = os.environ.get(nome, "")
    return int(valor) if valor.strip() else padrao


_carregar_env()

HOST = os.environ.get("CRIPTO_HOST", "127.0.0.1")
PORTA = _inteiro("CRIPTO_PORTA", 8001)

# Chave compartilhada com a API Node.js. Sem ela o serviço não sobe.
CHAVE_INTERNA = os.environ.get("CRIPTO_CHAVE_INTERNA", "")

# Parâmetros do Argon2id.
ARGON2_TEMPO = _inteiro("ARGON2_TEMPO", 3)
ARGON2_MEMORIA_KIB = _inteiro("ARGON2_MEMORIA_KIB", 65536)
ARGON2_PARALELISMO = _inteiro("ARGON2_PARALELISMO", 4)

# Máximo de cálculos de hash ao mesmo tempo (protege memória e CPU).
MAX_SIMULTANEAS = _inteiro("CRIPTO_MAX_SIMULTANEAS", 4)

# Tamanho máximo do corpo das requisições, em bytes.
# Até ~64 KB: cabe um extrato inteiro (100 descrições cifradas) num pedido só.
MAX_CORPO_BYTES = 64 * 1024

# JWT (EdDSA / Ed25519). A chave privada nunca sai deste serviço.
_PASTA = Path(__file__).resolve().parent.parent
JWT_CHAVE_PRIVADA = os.environ.get("JWT_CHAVE_PRIVADA", str(_PASTA / "chaves" / "jwt_privada.pem"))
# Chaves públicas antigas, separadas por vírgula, aceitas durante a rotação de chave.
JWT_CHAVES_ANTERIORES = [c.strip() for c in os.environ.get("JWT_CHAVES_ANTERIORES", "").split(",") if c.strip()]
JWT_EMISSOR = "parabon-auth"
JWT_PUBLICO = "parabon-api"
JWT_ACCESS_MAX_SEGUNDOS = _inteiro("JWT_ACCESS_MAX_SEGUNDOS", 60 * 60)
JWT_REFRESH_MAX_SEGUNDOS = _inteiro("JWT_REFRESH_MAX_SEGUNDOS", 30 * 24 * 60 * 60)

# Cifra de dados pessoais (AES-256-GCM) e índice cego (HMAC-SHA256).
# Gerar com: python -m app.gerar_chaves_dados
DADOS_CHAVES = [c.strip() for c in os.environ.get("DADOS_CHAVES", "").split(",") if c.strip()]
DADOS_CHAVE_ATUAL = os.environ.get("DADOS_CHAVE_ATUAL", "")
INDICE_CHAVE = os.environ.get("INDICE_CHAVE", "")

# Origens aceitas. Somente a própria máquina.
HOSTS_PERMITIDOS = set(HOSTS_LOOPBACK)


def validar() -> None:
    """Impede a inicialização com configuração insegura."""
    if HOST not in HOSTS_LOOPBACK:
        raise RuntimeError("CRIPTO_HOST deve ser 127.0.0.1 ou ::1. O serviço é somente interno.")
    if len(CHAVE_INTERNA) < 32:
        raise RuntimeError("CRIPTO_CHAVE_INTERNA ausente ou com menos de 32 caracteres.")
    if not Path(JWT_CHAVE_PRIVADA).is_file():
        raise RuntimeError(
            f"Chave JWT não encontrada em {JWT_CHAVE_PRIVADA}. Gere com: python -m app.gerar_chave_jwt"
        )
    if not DADOS_CHAVES or not DADOS_CHAVE_ATUAL or not INDICE_CHAVE:
        raise RuntimeError("Chaves de dados ausentes. Gere com: python -m app.gerar_chaves_dados")
