import bcrypt

from app import config


def test_hash_e_verificacao(cliente, cabecalho):
    resposta = cliente.post("/interno/senha/hash", json={"senha": "Senha@123"}, headers=cabecalho)
    assert resposta.status_code == 200
    hash_gerado = resposta.json()["hash"]
    assert hash_gerado.startswith("$argon2id$")
    assert "Senha@123" not in hash_gerado

    certa = cliente.post(
        "/interno/senha/verificar", json={"senha": "Senha@123", "hash": hash_gerado}, headers=cabecalho
    )
    assert certa.json() == {"valida": True, "novoHash": None}

    errada = cliente.post(
        "/interno/senha/verificar", json={"senha": "Errada@123", "hash": hash_gerado}, headers=cabecalho
    )
    assert errada.json() == {"valida": False, "novoHash": None}


def test_usuario_inexistente_retorna_falso(cliente, cabecalho):
    resposta = cliente.post("/interno/senha/verificar", json={"senha": "Senha@123"}, headers=cabecalho)
    assert resposta.json() == {"valida": False, "novoHash": None}


def test_hash_invalido_retorna_falso(cliente, cabecalho):
    resposta = cliente.post(
        "/interno/senha/verificar", json={"senha": "Senha@123", "hash": "lixo"}, headers=cabecalho
    )
    assert resposta.json()["valida"] is False


def test_bcrypt_do_backend_antigo_pede_rehash(cliente, cabecalho):
    antigo = bcrypt.hashpw(b"Senha@123", bcrypt.gensalt(rounds=4)).decode()
    resposta = cliente.post(
        "/interno/senha/verificar", json={"senha": "Senha@123", "hash": antigo}, headers=cabecalho
    )
    corpo = resposta.json()
    assert corpo["valida"] is True
    assert corpo["novoHash"].startswith("$argon2id$")


def test_bcrypt_de_exemplo_do_banco_e_recusado(cliente, cabecalho):
    exemplo = "$2b$12$HASH_EXEMPLO_NAO_USAR_EM_PRODUCAO"
    resposta = cliente.post(
        "/interno/senha/verificar", json={"senha": "Senha@123", "hash": exemplo}, headers=cabecalho
    )
    assert resposta.json() == {"valida": False, "novoHash": None}


def test_sem_chave_interna_recusa(cliente):
    assert cliente.post("/interno/senha/hash", json={"senha": "x"}).status_code == 401
    errada = {"X-Chave-Interna": "outra"}
    assert cliente.post("/interno/senha/hash", json={"senha": "x"}, headers=errada).status_code == 401


def test_origem_externa_recusa(cliente, cabecalho, monkeypatch):
    monkeypatch.setattr(config, "HOSTS_PERMITIDOS", {"127.0.0.1"})
    assert cliente.post("/interno/senha/hash", json={"senha": "x"}, headers=cabecalho).status_code == 403


def test_campos_extras_e_tamanho(cliente, cabecalho):
    extra = cliente.post("/interno/senha/hash", json={"senha": "x", "admin": True}, headers=cabecalho)
    assert extra.status_code == 400
    longa = cliente.post("/interno/senha/hash", json={"senha": "a" * 129}, headers=cabecalho)
    assert longa.status_code == 400
    assert "a" * 129 not in longa.text


def test_corpo_grande_recusa(cliente, cabecalho):
    corpo = '{"senha": "' + "a" * 70000 + '"}'  # acima do limite de 64 KB
    resposta = cliente.post(
        "/interno/senha/hash",
        content=corpo,
        headers={**cabecalho, "Content-Type": "application/json"},
    )
    assert resposta.status_code == 413


def test_documentacao_desligada(cliente):
    assert cliente.get("/docs").status_code == 404
    assert cliente.get("/openapi.json").status_code == 404
