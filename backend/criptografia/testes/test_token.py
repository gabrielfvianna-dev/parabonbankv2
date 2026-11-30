import hashlib


def test_gerar_token(cliente, cabecalho):
    primeiro = cliente.post("/interno/token/gerar", headers=cabecalho).json()
    segundo = cliente.post("/interno/token/gerar", headers=cabecalho).json()

    assert len(primeiro["token"]) == 43
    assert primeiro["token"] != segundo["token"]
    assert primeiro["tokenHash"] == hashlib.sha256(primeiro["token"].encode()).hexdigest()


def test_hash_de_token(cliente, cabecalho):
    gerado = cliente.post("/interno/token/gerar", headers=cabecalho).json()
    resposta = cliente.post("/interno/token/hash", json={"token": gerado["token"]}, headers=cabecalho)
    assert resposta.json()["tokenHash"] == gerado["tokenHash"]


def test_token_com_formato_invalido(cliente, cabecalho):
    for invalido in ["curto", "../../etc/passwd", "x" * 43 + "!", "' OR 1=1 --"]:
        resposta = cliente.post("/interno/token/hash", json={"token": invalido}, headers=cabecalho)
        assert resposta.status_code == 400


def test_token_exige_chave(cliente):
    assert cliente.post("/interno/token/gerar").status_code == 401
