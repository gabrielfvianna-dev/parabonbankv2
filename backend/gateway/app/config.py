"""Configuração do gateway, lida das variáveis de ambiente."""

import os
from pathlib import Path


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

# "0.0.0.0" permite que o celular (Expo Go) acesse pela rede local.
HOST = os.environ.get("GATEWAY_HOST", "0.0.0.0")
PORTA = _inteiro("GATEWAY_PORTA", 3000)

# HTTPS: com certificado e chave definidos, o gateway só aceita TLS.
TLS_CERT = os.environ.get("GATEWAY_TLS_CERT", "")
TLS_CHAVE = os.environ.get("GATEWAY_TLS_CHAVE", "")

# HTTPS é obrigatório. HTTP só sobe com esta opção ligada, e apenas para
# desenvolvimento na rede local (Expo Go).
PERMITIR_HTTP = os.environ.get("GATEWAY_PERMITIR_HTTP", "false") == "true"

# Só ative se houver outro proxy na frente do gateway (ex.: balanceador com HTTPS).
CONFIAR_PROXY = os.environ.get("GATEWAY_CONFIAR_PROXY", "false") == "true"

# Serviço de autenticação.
AUTH_URL = os.environ.get("AUTH_URL", "http://127.0.0.1:8002").rstrip("/")
AUTH_CHAVE = os.environ.get("AUTH_CHAVE_INTERNA", "")

# Demais módulos (contas, clientes, Pix).
API_URL = os.environ.get("API_URL", "http://127.0.0.1:3001").rstrip("/")
API_CHAVE = os.environ.get("API_CHAVE_GATEWAY", "")

CORS_ORIGENS = [
    origem.strip()
    for origem in os.environ.get("CORS_ORIGENS", "http://localhost:8081,http://localhost:19006").split(",")
    if origem.strip() and origem.strip() != "*"
]

MAX_CORPO_BYTES = 10 * 1024
# Fotos do rosto (cadastro: 3 fotos; confirmação: 2). Só nas rotas de biometria.
MAX_CORPO_BIOMETRIA = 4 * 1024 * 1024
TIMEOUT_SEGUNDOS = 10.0

# Limites por IP: (máximo de requisições, janela em segundos).
LIMITE_AUTH = (_inteiro("RATE_LIMIT_AUTH_MAX", 20), 15 * 60)
LIMITE_REFRESH = (_inteiro("RATE_LIMIT_REFRESH_MAX", 60), 15 * 60)
LIMITE_PIX = (_inteiro("RATE_LIMIT_PIX_MAX", 30), 60)
LIMITE_GERAL = (_inteiro("RATE_LIMIT_GERAL_MAX", 300), 60)


def validar() -> None:
    if len(AUTH_CHAVE) < 32:
        raise RuntimeError("AUTH_CHAVE_INTERNA ausente ou com menos de 32 caracteres.")
    if len(API_CHAVE) < 32:
        raise RuntimeError("API_CHAVE_GATEWAY ausente ou com menos de 32 caracteres.")
    if bool(TLS_CERT) != bool(TLS_CHAVE):
        raise RuntimeError("Defina GATEWAY_TLS_CERT e GATEWAY_TLS_CHAVE juntos.")
    if not TLS_CERT and not PERMITIR_HTTP and not CONFIAR_PROXY:
        raise RuntimeError(
            "HTTPS é obrigatório: defina GATEWAY_TLS_CERT e GATEWAY_TLS_CHAVE "
            "(ou GATEWAY_PERMITIR_HTTP=true somente em desenvolvimento)."
        )
