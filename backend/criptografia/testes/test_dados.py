import base64
import os

from app import config
from app.servicos import dados


def proteger(cliente, cabecalho, campos, indexar=()):
    return cliente.post("/interno/dados/proteger", json={"campos": campos, "indexar": list(indexar)}, headers=cabecalho)


def abrir(cliente, cabecalho, campos):
    return cliente.post("/interno/dados/abrir", json={"campos": campos}, headers=cabecalho)


def test_cifra_e_abre(cliente, cabecalho):
    resposta = proteger(cliente, cabecalho, {"cpf": "52998224725", "email": "maria@exemplo.com"}, ["cpf"])
    corpo = resposta.json()
    assert "52998224725" not in resposta.text and "maria@exemplo.com" not in resposta.text
    assert corpo["cifrados"]["cpf"].startswith("v1:")
    assert len(corpo["indices"]["cpf"]) == 64 and "email" not in corpo["indices"]
    aberto = abrir(cliente, cabecalho, corpo["cifrados"]).json()
    assert aberto["valores"] == {"cpf": "52998224725", "email": "maria@exemplo.com"}
    assert aberto["recifrar"] == []


def test_lote_cifra_e_abre_na_mesma_ordem(cliente, cabecalho):
    valores = ["Pix enviado para Maria", "Cobrança de aluguel", "Empréstimo pessoal"]
    resposta = cliente.post("/interno/dados/proteger-lote",
                            json={"campo": "transacao_descricao", "valores": valores}, headers=cabecalho)
    cifrados = resposta.json()["cifrados"]
    assert len(cifrados) == 3 and all(c.startswith("v1:") for c in cifrados)
    assert "Maria" not in resposta.text
    aberto = cliente.post("/interno/dados/abrir-lote",
                          json={"campo": "transacao_descricao", "cifrados": [cifrados[0], None, cifrados[2]]},
                          headers=cabecalho).json()
    assert aberto["valores"] == [valores[0], None, valores[2]]
    # O nome do campo faz parte da cifra: descrição de transação não abre como descrição de Pix.
    errado = cliente.post("/interno/dados/abrir-lote", json={"campo": "pix_descricao", "cifrados": cifrados[:1]},
                          headers=cabecalho)
    assert errado.status_code == 422


def test_documento_grande_cifra_abre_e_tem_impressao_digital(cliente, cabecalho):
    contrato = '{"tipo":"PESSOAL","cronograma":[' + ",".join(['{"n":1,"valor":"100.00"}'] * 300) + "]}"
    assert len(contrato) > 5000
    r = cliente.post("/interno/dados/proteger-documento",
                     json={"campo": "contrato_emprestimo", "valor": contrato}, headers=cabecalho).json()
    assert r["cifrado"].startswith("v1:") and "PESSOAL" not in r["cifrado"]
    assert len(r["impressaoDigital"]) == 64
    aberto = cliente.post("/interno/dados/abrir-documento",
                          json={"campo": "contrato_emprestimo", "cifrado": r["cifrado"]}, headers=cabecalho).json()
    assert aberto["valor"] == contrato


def test_mesmo_valor_cifra_diferente_mas_indice_igual(cliente, cabecalho):
    a = proteger(cliente, cabecalho, {"cpf": "52998224725"}, ["cpf"]).json()
    b = proteger(cliente, cabecalho, {"cpf": "52998224725"}, ["cpf"]).json()
    assert a["cifrados"]["cpf"] != b["cifrados"]["cpf"]  # nonce aleatório
    assert a["indices"]["cpf"] == b["indices"]["cpf"]  # busca e UNIQUE funcionam


def test_indice_depende_do_campo(cliente, cabecalho):
    resposta = cliente.post("/interno/dados/indice", json={"campos": {"cpf": "1", "telefone": "1"}}, headers=cabecalho)
    indices = resposta.json()["indices"]
    assert indices["cpf"] != indices["telefone"]


def test_dado_de_um_campo_nao_abre_em_outro(cliente, cabecalho):
    cpf = proteger(cliente, cabecalho, {"cpf": "52998224725"}).json()["cifrados"]["cpf"]
    assert abrir(cliente, cabecalho, {"email": cpf}).status_code == 422


def test_dado_adulterado_e_recusado(cliente, cabecalho):
    cpf = proteger(cliente, cabecalho, {"cpf": "52998224725"}).json()["cifrados"]["cpf"]
    versao, corpo = cpf.split(":")
    bruto = bytearray(base64.b64decode(corpo))
    bruto[-1] ^= 1
    adulterado = versao + ":" + base64.b64encode(bytes(bruto)).decode()
    assert abrir(cliente, cabecalho, {"cpf": adulterado}).status_code == 422


def test_rotacao_de_chave(cliente, cabecalho, monkeypatch):
    antigo = proteger(cliente, cabecalho, {"cpf": "52998224725"}).json()["cifrados"]["cpf"]
    nova = "v2:" + base64.b64encode(os.urandom(32)).decode()
    monkeypatch.setattr(config, "DADOS_CHAVES", config.DADOS_CHAVES + [nova])
    monkeypatch.setattr(config, "DADOS_CHAVE_ATUAL", "v2")
    dados.carregar_chaves()
    aberto = abrir(cliente, cabecalho, {"cpf": antigo}).json()
    assert aberto["valores"]["cpf"] == "52998224725"
    assert aberto["recifrar"] == ["cpf"]
    assert proteger(cliente, cabecalho, {"cpf": "1"}).json()["cifrados"]["cpf"].startswith("v2:")


def test_entradas_invalidas(cliente, cabecalho):
    assert proteger(cliente, cabecalho, {"CPF; DROP": "1"}).status_code == 400
    assert proteger(cliente, cabecalho, {"cpf": "1"}, ["email"]).status_code == 400
    assert proteger(cliente, cabecalho, {"cpf": "x" * 256}).status_code == 400
    assert cliente.post("/interno/dados/abrir", json={"campos": {"cpf": "v1:x"}}).status_code == 401
