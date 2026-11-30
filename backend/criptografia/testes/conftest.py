import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

from app import config
from app.main import app
import base64
import os

from app.servicos import dados as dados_servico
from app.servicos import jwt as jwt_servico

CHAVE_TESTE = "chave-de-teste-com-mais-de-32-caracteres-123"


def gravar_chave(caminho):
    privada = Ed25519PrivateKey.generate()
    caminho.write_bytes(
        privada.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    return privada


@pytest.fixture
def chave_jwt(tmp_path, monkeypatch):
    caminho = tmp_path / "jwt_privada.pem"
    privada = gravar_chave(caminho)
    monkeypatch.setattr(config, "JWT_CHAVE_PRIVADA", str(caminho))
    monkeypatch.setattr(config, "JWT_CHAVES_ANTERIORES", [])
    jwt_servico.carregar_chaves()
    return privada


@pytest.fixture
def chaves_dados(monkeypatch):
    monkeypatch.setattr(config, "DADOS_CHAVES", ["v1:" + base64.b64encode(os.urandom(32)).decode()])
    monkeypatch.setattr(config, "DADOS_CHAVE_ATUAL", "v1")
    monkeypatch.setattr(config, "INDICE_CHAVE", base64.b64encode(os.urandom(32)).decode())
    dados_servico.carregar_chaves()


@pytest.fixture
def cliente(monkeypatch, chave_jwt, chaves_dados):
    monkeypatch.setattr(config, "CHAVE_INTERNA", CHAVE_TESTE)
    # O TestClient se identifica como "testclient" em vez de 127.0.0.1.
    monkeypatch.setattr(config, "HOSTS_PERMITIDOS", {"testclient"})
    return TestClient(app)


@pytest.fixture
def cabecalho():
    return {"X-Chave-Interna": CHAVE_TESTE}
