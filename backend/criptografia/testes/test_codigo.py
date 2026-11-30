def gerar(cliente, cabecalho, contexto="conta-1"):
    return cliente.post("/interno/codigo/gerar", json={"contexto": contexto}, headers=cabecalho).json()


def conferir(cliente, cabecalho, contexto, codigo, assinatura):
    resposta = cliente.post(
        "/interno/codigo/conferir",
        json={"contexto": contexto, "codigo": codigo, "assinatura": assinatura},
        headers=cabecalho,
    )
    return resposta.json()["valido"]


def test_codigo_tem_6_digitos_e_confere(cliente, cabecalho):
    gerado = gerar(cliente, cabecalho)
    assert len(gerado["codigo"]) == 6 and gerado["codigo"].isdigit()
    assert gerado["codigo"] not in gerado["assinatura"]
    assert conferir(cliente, cabecalho, "conta-1", gerado["codigo"], gerado["assinatura"])


def test_codigo_errado_ou_de_outra_conta_nao_vale(cliente, cabecalho):
    gerado = gerar(cliente, cabecalho)
    errado = "000000" if gerado["codigo"] != "000000" else "111111"
    assert not conferir(cliente, cabecalho, "conta-1", errado, gerado["assinatura"])
    assert not conferir(cliente, cabecalho, "conta-2", gerado["codigo"], gerado["assinatura"])


def test_exige_chave_interna(cliente):
    assert cliente.post("/interno/codigo/gerar", json={"contexto": "x"}).status_code == 401
