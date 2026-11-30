"""Testes sem banco real e sem serviço de criptografia real: ambos são simulados."""

import time
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import config, servicos
from app.cripto import TokenRecusado
from app.main import app

CHAVE = "chave-auth-de-teste-com-mais-de-32-caracteres"

# Como o banco guarda: CPF, e-mail e telefone só cifrados (cifra simulada "enc:<campo>:<valor>").
CLIENTE = {
    "id": 1, "nome_completo": "Maria da Silva", "nome_social": None,
    "data_nascimento": date(1995, 3, 15), "status": "ATIVO",
    "data_cadastro": datetime(2026, 11, 29, 10, 0, 0), "ultimo_acesso": None,
    "cpf_cifrado": "enc:cpf:52998224725", "email_cifrado": "enc:email:maria@exemplo.com",
    "telefone_cifrado": "enc:telefone:11999990000",
}

CONTA = {
    "id": 10, "codigo_banco": "999", "codigo_agencia": "0001", "digito_agencia": "0",
    "numero_conta": "12345678", "digito": "5", "tipo_conta": "DIGITAL", "saldo": Decimal("0.00"),
    "limite_cheque_especial": Decimal("0.00"), "status": "ATIVA", "tipo_titular": "TITULAR",
    "data_abertura": datetime(2026, 11, 29, 10, 0, 0),
}


class Estado:
    """Guarda o que o serviço fez no "banco" simulado."""

    def __init__(self):
        self.usuario = None
        self.sessao = None
        self.bloquear_na_proxima = False
        self.chamadas = []
        self.contador_jti = 0


def sessao_ativa(token_hash: str, **extra) -> dict:
    base = {"sessao_id": 5, "cliente_id": 1, "token_hash": token_hash, "status": "ATIVA", "expirada": 0,
            "segundos_restantes": 28800, "cliente_status": "ATIVO", "usuario_id": 2, "usuario_status": "ATIVO"}
    base.update(extra)
    return base


@pytest.fixture
def estado(monkeypatch):
    e = Estado()

    @contextmanager
    def transacao():
        yield object()

    def registrar(nome, retorno=None):
        def funcao(*args, **kwargs):
            e.chamadas.append((nome, args[1:], kwargs))
            return retorno() if callable(retorno) else retorno
        return funcao

    def inserir_sessao(cur, cliente_id, refresh_hash, minutos, ip=None):
        e.chamadas.append(("inserir_sessao", (cliente_id, refresh_hash, minutos), {}))
        e.sessao = sessao_ativa(refresh_hash)
        return {"id": 5, "segundos_restantes": minutos * 60}

    def trocar_refresh(cur, sessao_id, hash_atual, hash_novo):
        e.chamadas.append(("trocar_refresh", (sessao_id, hash_atual, hash_novo), {}))
        if e.sessao and e.sessao["token_hash"] == hash_atual and e.sessao["status"] == "ATIVA":
            e.sessao["token_hash"] = hash_novo
            return True
        return False

    def encerrar_sessao(cur, sessao_id):
        e.chamadas.append(("encerrar_sessao", (sessao_id,), {}))
        if e.sessao:
            e.sessao["status"] = "ENCERRADA"

    repo = SimpleNamespace(
        marcar_uso_sessao=lambda sessao_id, ip: None,
        buscar_duplicados=registrar("buscar_duplicados", []),
        inserir_cliente=registrar("inserir_cliente", 1),
        inserir_usuario=registrar("inserir_usuario", 2),
        buscar_agencia_padrao=registrar("buscar_agencia_padrao", 1),
        abrir_conta=registrar("abrir_conta", 10),
        inserir_titularidade=registrar("inserir_titularidade"),
        registrar_auditoria=registrar("registrar_auditoria"),
        buscar_cliente=registrar("buscar_cliente", CLIENTE),
        buscar_conta_principal=registrar("buscar_conta_principal", CONTA),
        buscar_para_login=registrar("buscar_para_login", lambda: e.usuario),
        buscar_usuario=registrar("buscar_usuario", lambda: e.usuario),
        registrar_senha_errada=registrar("registrar_senha_errada", lambda: e.bloquear_na_proxima),
        limpar_tentativas=registrar("limpar_tentativas"),
        registrar_login=registrar("registrar_login"),
        atualizar_ultimo_acesso=registrar("atualizar_ultimo_acesso"),
        atualizar_senha_hash=registrar("atualizar_senha_hash"),
        inserir_sessao=inserir_sessao,
        buscar_sessao=registrar("buscar_sessao", lambda: dict(e.sessao) if e.sessao else None),
        trocar_refresh=trocar_refresh,
        expirar_sessao=registrar("expirar_sessao"),
        encerrar_sessao=encerrar_sessao,
    )

    # JWT simulado: "tipo|cliente|sessao|jti". A assinatura real é testada no serviço de criptografia.
    def gerar_identificador():
        e.contador_jti += 1
        jti = f"{e.contador_jti:043d}"
        return jti, "h" + jti

    def assinar_jwt(cliente_id, sessao_id, tipo, ttl, jti=None):
        jti = jti or "a" * 43
        return {"token": f"{tipo}|{cliente_id}|{sessao_id}|{jti}", "jti": jti, "jtiHash": "h" + jti,
                "expiraEm": int(time.time()) + ttl}

    def verificar_jwt(token, tipo):
        if token == "expirado":
            raise TokenRecusado("expirado")
        partes = token.split("|")
        if len(partes) != 4 or partes[0] != tipo:
            raise TokenRecusado("invalido")
        return {"clienteId": int(partes[1]), "sessaoId": int(partes[2]), "jtiHash": "h" + partes[3],
                "expiraEm": int(time.time()) + 60}

    def proteger(campos, indexar):
        e.chamadas.append(("cripto.proteger", (dict(campos), list(indexar)), {}))
        return ({c: f"enc:{c}:{v}" for c, v in campos.items()}, {c: f"idx:{c}:{campos[c]}" for c in indexar})

    def abrir(campos):
        return {c: v.split(":", 2)[2] for c, v in campos.items()}

    cripto = SimpleNamespace(
        TokenRecusado=TokenRecusado,
        proteger=proteger,
        abrir=abrir,
        indice=lambda campo, valor: f"idx:{campo}:{valor}",
        gerar_hash_senha=lambda senha: "$argon2id$hash-de-" + senha,
        verificar_senha=lambda senha, h: (
            (h == "$argon2id$hash-de-" + senha or h == "$2b$antigo-" + senha),
            ("$argon2id$hash-de-" + senha) if h == "$2b$antigo-" + senha else None,
        ),
        gerar_identificador=gerar_identificador,
        assinar_jwt=assinar_jwt,
        verificar_jwt=verificar_jwt,
    )

    monkeypatch.setattr(servicos, "repo", repo)
    monkeypatch.setattr(servicos, "cripto", cripto)
    monkeypatch.setattr(servicos, "transacao", transacao)
    # Sem 2FA nos testes antigos (os testes de 2FA ficam em test_totp.py): nada aqui toca o banco real.
    monkeypatch.setattr(servicos.seguranca_conta, "exige_2fa", lambda usuario_id: False)
    monkeypatch.setattr(config, "CHAVE_INTERNA", CHAVE)
    monkeypatch.setattr(config, "HOSTS_PERMITIDOS", {"testclient"})
    return e


@pytest.fixture
def cliente(estado):
    return TestClient(app)


@pytest.fixture
def cabecalho():
    return {"X-Chave-Interna": CHAVE, "X-Forwarded-For": "203.0.113.7"}


def usuario_ativo(**extra):
    base = {**CLIENTE, "usuario_id": 2, "senha_hash": "$argon2id$hash-de-Senha@123",
            "usuario_status": "ATIVO", "bloqueado": 0, "cliente_id": 1}
    base.update(extra)
    return base
