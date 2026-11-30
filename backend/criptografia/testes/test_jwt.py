import base64
import json
import time

import jwt as pyjwt
from cryptography.hazmat.primitives import serialization

from app import config
from app.servicos import jwt as jwt_servico
from testes.conftest import gravar_chave

JTI = "j" * 43


def assinar(cliente, cabecalho, **extra):
    corpo = {"clienteId": 1, "sessaoId": 5, "tipo": "access", "ttlSegundos": 900, **extra}
    return cliente.post("/interno/jwt/assinar", json=corpo, headers=cabecalho)


def verificar(cliente, cabecalho, token, tipo="access"):
    return cliente.post("/interno/jwt/verificar", json={"token": token, "tipo": tipo}, headers=cabecalho)


def test_assina_e_verifica(cliente, cabecalho):
    assinado = assinar(cliente, cabecalho).json()
    assert pyjwt.get_unverified_header(assinado["token"])["alg"] == "EdDSA"
    resposta = verificar(cliente, cabecalho, assinado["token"])
    assert resposta.status_code == 200
    corpo = resposta.json()
    assert corpo["clienteId"] == 1 and corpo["sessaoId"] == 5
    assert corpo["jtiHash"] == assinado["jtiHash"]


def test_jti_informado_e_ttl_limitado(cliente, cabecalho):
    agora = int(time.time())
    assinado = assinar(cliente, cabecalho, tipo="refresh", jti=JTI, ttlSegundos=10**9).json()
    assert assinado["jti"] == JTI
    assert assinado["expiraEm"] <= agora + config.JWT_REFRESH_MAX_SEGUNDOS + 1
    acesso = assinar(cliente, cabecalho, ttlSegundos=10**9).json()
    assert acesso["expiraEm"] <= agora + config.JWT_ACCESS_MAX_SEGUNDOS + 1


def test_tipo_errado_e_recusado(cliente, cabecalho):
    refresh = assinar(cliente, cabecalho, tipo="refresh").json()["token"]
    resposta = verificar(cliente, cabecalho, refresh, "access")
    assert resposta.status_code == 401
    assert resposta.json()["motivo"] == "invalido"


def test_token_expirado(cliente, cabecalho, monkeypatch):
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() - 300)  # assinado há 5 minutos
    token = assinar(cliente, cabecalho, ttlSegundos=60).json()["token"]
    monkeypatch.setattr(time, "time", real)
    resposta = verificar(cliente, cabecalho, token)
    assert resposta.json()["motivo"] == "expirado"


def test_assinatura_adulterada(cliente, cabecalho):
    token = assinar(cliente, cabecalho).json()["token"]
    cabeca, carga, assinatura = token.split(".")
    dados = json.loads(base64.urlsafe_b64decode(carga + "=="))
    dados["sub"] = "2"
    carga_falsa = base64.urlsafe_b64encode(json.dumps(dados).encode()).decode().rstrip("=")
    assert verificar(cliente, cabecalho, f"{cabeca}.{carga_falsa}.{assinatura}").status_code == 401


def test_alg_none_e_hs256_recusados(cliente, cabecalho):
    claims = {"iss": config.JWT_EMISSOR, "aud": config.JWT_PUBLICO, "sub": "1", "sid": 5, "typ": "access",
              "jti": JTI, "iat": int(time.time()), "nbf": int(time.time()), "exp": int(time.time()) + 60}
    kid = jwt_servico._kid_atual
    sem_assinatura = pyjwt.encode(claims, None, algorithm="none", headers={"kid": kid})
    assert verificar(cliente, cabecalho, sem_assinatura).status_code == 401
    publica = jwt_servico._publicas[kid].public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    hs256 = pyjwt.encode(claims, publica.hex(), algorithm="HS256", headers={"kid": kid})
    assert verificar(cliente, cabecalho, hs256).status_code == 401


def test_chave_de_outro_emissor_recusada(cliente, cabecalho, tmp_path):
    outra = gravar_chave(tmp_path / "outra.pem")
    claims = {"iss": config.JWT_EMISSOR, "aud": config.JWT_PUBLICO, "sub": "1", "sid": 5, "typ": "access",
              "jti": JTI, "iat": int(time.time()), "nbf": int(time.time()), "exp": int(time.time()) + 60}
    falso = pyjwt.encode(claims, outra, algorithm="EdDSA", headers={"kid": jwt_servico._kid_atual})
    assert verificar(cliente, cabecalho, falso).status_code == 401


def test_rotacao_de_chave(cliente, cabecalho, tmp_path, monkeypatch):
    antigo = assinar(cliente, cabecalho).json()["token"]
    publica_antiga = tmp_path / "antiga.pem"
    publica_antiga.write_bytes(
        jwt_servico._privada.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    nova = tmp_path / "nova.pem"
    gravar_chave(nova)
    monkeypatch.setattr(config, "JWT_CHAVE_PRIVADA", str(nova))
    monkeypatch.setattr(config, "JWT_CHAVES_ANTERIORES", [str(publica_antiga)])
    jwt_servico.carregar_chaves()
    assert verificar(cliente, cabecalho, antigo).status_code == 200
    novo = assinar(cliente, cabecalho).json()["token"]
    assert verificar(cliente, cabecalho, novo).status_code == 200


def test_jwt_exige_chave_interna(cliente):
    assert cliente.post("/interno/jwt/assinar", json={}).status_code == 401
