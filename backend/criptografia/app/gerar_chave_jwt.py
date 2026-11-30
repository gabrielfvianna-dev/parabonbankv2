"""Gera o par de chaves Ed25519 usado para assinar os JWT.

Uso: python -m app.gerar_chave_jwt
Cria chaves/jwt_privada.pem (fica só neste serviço) e chaves/jwt_publica.pem.
Para trocar a chave: mova a pública antiga para JWT_CHAVES_ANTERIORES e gere outra.
"""

import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app import config


def main() -> None:
    privada_caminho = Path(config.JWT_CHAVE_PRIVADA)
    if privada_caminho.exists():
        sys.exit(f"Já existe uma chave em {privada_caminho}. Nada foi alterado.")
    privada_caminho.parent.mkdir(parents=True, exist_ok=True)

    privada = Ed25519PrivateKey.generate()
    privada_caminho.write_bytes(
        privada.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    publica_caminho = privada_caminho.with_name("jwt_publica.pem")
    publica_caminho.write_bytes(
        privada.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    print(f"Chave privada: {privada_caminho}")
    print(f"Chave pública: {publica_caminho}")


if __name__ == "__main__":
    main()
