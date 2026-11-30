"""Configuração do serviço de autenticação, lida das variáveis de ambiente."""

import logging
import os
from pathlib import Path

HOSTS_LOOPBACK = {"127.0.0.1", "::1"}


def _carregar_env() -> None:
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

HOST = os.environ.get("AUTH_HOST", "127.0.0.1")
PORTA = _inteiro("AUTH_PORTA", 8002)

# Chave exigida de quem chama este serviço (gateway e módulos internos).
CHAVE_INTERNA = os.environ.get("AUTH_CHAVE_INTERNA", "")

# Serviço de criptografia (pai).
CRIPTO_URL = os.environ.get("CRIPTO_URL", "http://127.0.0.1:8001").rstrip("/")
CRIPTO_CHAVE = os.environ.get("CRIPTO_CHAVE_INTERNA", "")
CRIPTO_TIMEOUT_SEGUNDOS = 5.0

# Banco de dados (estrutura existente, sem alterações).
DB = {
    "host": os.environ.get("DB_HOST", "localhost"),
    "port": _inteiro("DB_PORT", 3306),
    "user": os.environ.get("DB_USER", ""),
    "password": os.environ.get("DB_PASSWORD", ""),
    "database": os.environ.get("DB_NAME", "sistema_bancario"),
}

BANCO_CODIGO = os.environ.get("BANCO_CODIGO", "999")
AGENCIA_CODIGO = os.environ.get("AGENCIA_CODIGO", "0001")

# Duração máxima da sessão (refresh token). Renovar não estende esse prazo.
SESSAO_MINUTOS = _inteiro("SESSAO_MINUTOS", 480)
# Duração do access token (JWT enviado em cada requisição).
ACCESS_MINUTOS = _inteiro("ACCESS_MINUTOS", 15)
LOGIN_MAX_TENTATIVAS = _inteiro("LOGIN_MAX_TENTATIVAS", 5)
LOGIN_BLOQUEIO_MINUTOS = _inteiro("LOGIN_BLOQUEIO_MINUTOS", 15)

# Recuperação de senha: código de 6 dígitos enviado por e-mail.
RECUPERACAO_MINUTOS = _inteiro("RECUPERACAO_MINUTOS", 10)
RECUPERACAO_MAX_TENTATIVAS = _inteiro("RECUPERACAO_MAX_TENTATIVAS", 5)
RECUPERACAO_INTERVALO_SEGUNDOS = _inteiro("RECUPERACAO_INTERVALO_SEGUNDOS", 60)

# E-mail (SMTP). Sem SMTP_HOST o código aparece só no terminal: use apenas em desenvolvimento.
# A senha fica cifrada (SMTP_SENHA_CIFRADA) e só o serviço de criptografia consegue abrir.
# Configure com: powershell -ExecutionPolicy Bypass -File backend\autenticacao\configurar_email.ps1
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORTA = _inteiro("SMTP_PORTA", 587)
SMTP_USUARIO = os.environ.get("SMTP_USUARIO", "")
SMTP_SENHA_CIFRADA = os.environ.get("SMTP_SENHA_CIFRADA", "")
SMTP_REMETENTE = os.environ.get("SMTP_REMETENTE", SMTP_USUARIO)

HOSTS_PERMITIDOS = set(HOSTS_LOOPBACK)
MAX_CORPO_BYTES = 10 * 1024


def validar() -> None:
    """Impede a inicialização com configuração insegura."""
    if HOST not in HOSTS_LOOPBACK:
        raise RuntimeError("AUTH_HOST deve ser 127.0.0.1 ou ::1. O acesso externo passa pelo gateway.")
    if len(CHAVE_INTERNA) < 32:
        raise RuntimeError("AUTH_CHAVE_INTERNA ausente ou com menos de 32 caracteres.")
    if len(CRIPTO_CHAVE) < 32:
        raise RuntimeError("CRIPTO_CHAVE_INTERNA ausente ou com menos de 32 caracteres.")
    if not DB["user"]:
        raise RuntimeError("DB_USER não definido.")
    if DB["user"] == "root":
        logging.getLogger("autenticacao").warning(
            "DB_USER=root. Use um usuário dedicado com permissões mínimas."
        )
