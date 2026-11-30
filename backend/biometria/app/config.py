"""Configuração do serviço de biometria facial, lida das variáveis de ambiente (arquivo .env da pasta).

Nada de segredo fica no código: as chaves vêm do .env (que não vai para o git).
"""

import os
from pathlib import Path

PASTA = Path(__file__).resolve().parent.parent
HOSTS_PERMITIDOS = {"127.0.0.1", "::1"}


def _carregar_env() -> None:
    """Carrega o .env da pasta do serviço, sem sobrescrever variáveis já definidas."""
    caminho = PASTA / ".env"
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

HOST = os.environ.get("BIO_HOST", "127.0.0.1")
PORTA = _inteiro("BIO_PORTA", 8003)

# Chave que os módulos Node enviam para chamar este serviço (X-Chave-Interna).
CHAVE_INTERNA = os.environ.get("BIO_CHAVE_INTERNA", "")

# Serviço de criptografia: é ele que cifra e abre a "assinatura" do rosto.
CRIPTO_URL = os.environ.get("CRIPTO_URL", "http://127.0.0.1:8001")
CRIPTO_CHAVE_INTERNA = os.environ.get("CRIPTO_CHAVE_INTERNA", "")

# Fotos chegam em JPEG/PNG (base64). 3 fotos de ~300 KB cabem com folga.
MAX_CORPO_BYTES = 4 * 1024 * 1024
MAX_FOTO_BYTES = 1_500_000

# Reconhecimento ao mesmo tempo (é pesado para o processador).
MAX_SIMULTANEAS = _inteiro("BIO_MAX_SIMULTANEAS", 2)

# Modelos do OpenCV Zoo (licença livre). A impressão digital (SHA-256) é conferida ao subir:
# se alguém trocar um modelo por outro, o serviço não sobe.
MODELO_DETECTOR = PASTA / "modelos" / "face_detection_yunet_2023mar.onnx"
MODELO_DETECTOR_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
MODELO_RECONHECEDOR = PASTA / "modelos" / "face_recognition_sface_2021dec.onnx"
MODELO_RECONHECEDOR_SHA256 = "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"

# Semelhança mínima (cosseno) para dizer "é a mesma pessoa". O OpenCV recomenda 0,363 para o SFace;
# aqui usamos um pouco mais alto, porque o rosto libera dinheiro.
LIMIAR_MESMA_PESSOA = float(os.environ.get("BIO_LIMIAR", "0.42"))

VERSAO = "parabon-biometria-v1"


def validar() -> None:
    faltando = [n for n, v in (("BIO_CHAVE_INTERNA", CHAVE_INTERNA), ("CRIPTO_CHAVE_INTERNA", CRIPTO_CHAVE_INTERNA)) if not v]
    if faltando:
        raise RuntimeError(f"configuração faltando no .env da biometria: {', '.join(faltando)}")
    if len(CHAVE_INTERNA) < 32:
        raise RuntimeError("BIO_CHAVE_INTERNA curta demais (use 32 caracteres ou mais).")
