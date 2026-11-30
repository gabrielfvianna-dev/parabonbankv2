from testes.conftest import usuario_ativo

CADASTRO = {
    "fullName": "Maria da Silva",
    "cpf": "52998224725",
    "birthDate": "15-03-1995",
    "email": "Maria@Exemplo.com",
    "phone": "11999990000",
    "password": "Senha@123",
    "confirmPassword": "Senha@123",
    "pin": "482915",
    "confirmPin": "482915",
    "termsAccepted": True,
}


def nomes(estado):
    return [nome for nome, *_ in estado.chamadas]


# ---------------------------------------------------------------- cadastro


def test_cadastro_cria_cliente_conta_e_guarda_so_o_hash(cliente, cabecalho, estado):
    resposta = cliente.post("/api/auth/cadastro", json=CADASTRO, headers=cabecalho)
    assert resposta.status_code == 201
    corpo = resposta.json()
    assert corpo["message"] == "Conta criada com sucesso."
    assert corpo["cliente"]["birthDate"] == "15-03-1995"
    assert corpo["conta"]["accountType"] == "DIGITAL"

    inserir_usuario = next(c for c in estado.chamadas if c[0] == "inserir_usuario")
    assert inserir_usuario[1][1] == "$argon2id$hash-de-Senha@123"
    inserir_cliente = next(c for c in estado.chamadas if c[0] == "inserir_cliente")
    gravado = inserir_cliente[1][0]
    # O banco recebe só cifra e índice: nenhum CPF, e-mail ou telefone em texto puro.
    assert set(gravado) == {"tipo_pessoa", "nome", "nome_social", "nascimento", "cpf_hash", "cpf_cifrado",
                            "email_hash", "email_cifrado", "telefone_cifrado"}
    assert gravado["tipo_pessoa"] == "PF"
    assert gravado["email_cifrado"] == "enc:email:maria@exemplo.com"  # normalizado antes de cifrar
    assert gravado["cpf_hash"] == "idx:cpf:52998224725"
    assert corpo["cliente"]["cpf"] == "52998224725"  # o próprio cliente recebe o dado aberto
    assert corpo["cliente"]["phone"] == "11999990000"
    assert "482915" not in str(estado.chamadas)  # PIN não é gravado
    auditoria = next(c for c in estado.chamadas if c[0] == "registrar_auditoria")
    assert auditoria[2]["ip"] == "203.0.113.7"


def test_cadastro_invalido_devolve_erros_por_campo(cliente, cabecalho):
    invalido = {**CADASTRO, "cpf": "11111111111", "password": "fraca", "termsAccepted": False}
    resposta = cliente.post("/api/auth/cadastro", json=invalido, headers=cabecalho)
    assert resposta.status_code == 400
    assert set(resposta.json()["errors"]) >= {"cpf", "password", "confirmPassword", "terms"}


def test_cadastro_duplicado_nao_revela_qual_campo(cliente, cabecalho, estado, monkeypatch):
    from app import servicos

    monkeypatch.setattr(servicos.repo, "buscar_duplicados", lambda *a: [{"id": 1}])
    resposta = cliente.post("/api/auth/cadastro", json=CADASTRO, headers=cabecalho)
    assert resposta.status_code == 409
    assert "errors" not in resposta.json()


CADASTRO_PJ = {
    **{k: v for k, v in CADASTRO.items() if k != "cpf"},
    "personType": "PJ",
    "fullName": "Padaria Pão Quente LTDA",
    "tradeName": "Pão Quente",
    "cnpj": "12.ABC.345/01DE-35",  # CNPJ alfanumérico (exemplo oficial da Receita)
    "birthDate": "01-02-2010",  # data de abertura da empresa
}


def test_cadastro_empresa_grava_cnpj_e_abre_conta_empresarial(cliente, cabecalho, estado):
    resposta = cliente.post("/api/auth/cadastro", json=CADASTRO_PJ, headers=cabecalho)
    assert resposta.status_code == 201
    gravado = next(c for c in estado.chamadas if c[0] == "inserir_cliente")[1][0]
    assert gravado["tipo_pessoa"] == "PJ"
    assert gravado["cnpj_hash"] == "idx:cnpj:12ABC34501DE35"  # normalizado antes do índice
    assert "cpf_hash" not in gravado
    assert gravado["nome_social"] == "Pão Quente"
    abrir = next(c for c in estado.chamadas if c[0] == "abrir_conta")
    assert abrir[1][1] == "EMPRESARIAL"


def test_cadastro_empresa_com_cnpj_invalido(cliente, cabecalho):
    resposta = cliente.post("/api/auth/cadastro", json={**CADASTRO_PJ, "cnpj": "12.ABC.345/01DE-36"}, headers=cabecalho)
    assert resposta.status_code == 400
    assert "cnpj" in resposta.json()["errors"]
    assert "CNPJ" in resposta.json()["message"]


def test_cadastro_tipo_de_pessoa_invalido(cliente, cabecalho):
    resposta = cliente.post("/api/auth/cadastro", json={**CADASTRO, "personType": "XX"}, headers=cabecalho)
    assert resposta.status_code == 400
    assert "personType" in resposta.json()["errors"]


def test_validacao_de_cnpj():
    from app.validacoes import cnpj_valido, tipo_de_documento

    assert cnpj_valido("11.222.333/0001-81")  # numérico
    assert cnpj_valido("12abc34501de35")  # alfanumérico, em minúsculas e sem pontuação
    assert not cnpj_valido("11.222.333/0001-82")
    assert not cnpj_valido("00.000.000/0000-00")
    assert tipo_de_documento("529.982.247-25") == "cpf"
    assert tipo_de_documento("11.222.333/0001-81") == "cnpj"
    assert tipo_de_documento("Maria@Exemplo.com") == "email"
    assert tipo_de_documento("12345") is None


def test_login_por_cnpj(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo()
    resposta = cliente.post(
        "/api/auth/login", json={"identifier": "12.abc.345/01de-35", "password": "Senha@123"}, headers=cabecalho
    )
    assert resposta.status_code == 200
    buscas = [c[1] for c in estado.chamadas if c[0] == "buscar_para_login"]
    assert buscas == [("cnpj", "idx:cnpj:12ABC34501DE35")]


def test_json_invalido(cliente, cabecalho):
    resposta = cliente.post(
        "/api/auth/cadastro", content="{nao json", headers={**cabecalho, "Content-Type": "application/json"}
    )
    assert resposta.status_code == 400


# ------------------------------------------------------------------- login


def test_login_por_email_ou_cpf(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo()
    for identificador in ("maria@exemplo.com", "529.982.247-25"):
        resposta = cliente.post(
            "/api/auth/login", json={"identifier": identificador, "password": "Senha@123"}, headers=cabecalho
        )
        assert resposta.status_code == 200
        corpo = resposta.json()
        assert corpo["token"].startswith("access|1|5|")  # campo que o app já usa
        assert corpo["refreshToken"].startswith("refresh|1|5|")
        assert corpo["tokenType"] == "Bearer"
        assert corpo["expiresIn"] == 15 * 60
        assert corpo["cliente"]["fullName"] == "Maria da Silva"

    buscas = [c[1] for c in estado.chamadas if c[0] == "buscar_para_login"]
    assert buscas == [("email", "idx:email:maria@exemplo.com"), ("cpf", "idx:cpf:52998224725")]
    assert corpo["cliente"]["email"] == "maria@exemplo.com"
    sessao = next(c for c in estado.chamadas if c[0] == "inserir_sessao")
    jti_refresh = corpo["refreshToken"].split("|")[3]
    assert sessao[1][1].startswith("h")  # banco recebe só o hash do jti
    assert jti_refresh not in str(sessao)


def test_login_usuario_inexistente_mensagem_generica(cliente, cabecalho, estado):
    resposta = cliente.post(
        "/api/auth/login", json={"identifier": "nao@existe.com", "password": "x"}, headers=cabecalho
    )
    assert resposta.status_code == 401
    assert resposta.json() == {"message": "E-mail, CPF/CNPJ ou senha inválidos."}
    auditoria = next(c for c in estado.chamadas if c[0] == "registrar_auditoria")
    assert auditoria[2]["acao"] == "LOGIN_IDENTIFICADOR_INEXISTENTE"
    assert auditoria[2]["ip"] == "203.0.113.7"
    assert "nao@existe.com" not in str(auditoria)  # o identificador digitado não vai para a auditoria


def test_login_senha_errada_e_bloqueio(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo()
    errada = {"identifier": "maria@exemplo.com", "password": "Errada@123"}
    assert cliente.post("/api/auth/login", json=errada, headers=cabecalho).status_code == 401
    estado.bloquear_na_proxima = True
    assert cliente.post("/api/auth/login", json=errada, headers=cabecalho).status_code == 423
    estado.usuario = usuario_ativo(bloqueado=1)
    certa = {"identifier": "maria@exemplo.com", "password": "Senha@123"}
    assert cliente.post("/api/auth/login", json=certa, headers=cabecalho).status_code == 423


def test_login_usuario_bloqueado_pelo_banco(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo(status="BLOQUEADO")
    resposta = cliente.post(
        "/api/auth/login", json={"identifier": "maria@exemplo.com", "password": "Senha@123"}, headers=cabecalho
    )
    assert resposta.status_code == 403


def test_login_com_bcrypt_antigo_regrava_hash(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo(senha_hash="$2b$antigo-Senha@123")
    resposta = cliente.post(
        "/api/auth/login", json={"identifier": "maria@exemplo.com", "password": "Senha@123"}, headers=cabecalho
    )
    assert resposta.status_code == 200
    atualizacao = next(c for c in estado.chamadas if c[0] == "atualizar_senha_hash")
    assert atualizacao[1][1] == "$argon2id$hash-de-Senha@123"


# --------------------------------------------------------- sessão e logout


def entrar(cliente, cabecalho, estado) -> dict:
    estado.usuario = usuario_ativo()
    resposta = cliente.post(
        "/api/auth/login", json={"identifier": "maria@exemplo.com", "password": "Senha@123"}, headers=cabecalho
    )
    return resposta.json()


def validar(cliente, cabecalho, token):
    return cliente.post("/interno/sessao/validar", json={"token": token}, headers=cabecalho)


def test_validar_sessao(cliente, cabecalho, estado):
    tokens = entrar(cliente, cabecalho, estado)
    assert validar(cliente, cabecalho, tokens["token"]).json() == {"sessaoId": 5, "clienteId": 1, "usuarioId": 2}


def test_refresh_nao_serve_como_access(cliente, cabecalho, estado):
    tokens = entrar(cliente, cabecalho, estado)
    assert validar(cliente, cabecalho, tokens["refreshToken"]).status_code == 401


def test_sessao_invalida_ou_expirada(cliente, cabecalho, estado):
    assert validar(cliente, cabecalho, "lixo").status_code == 401
    assert validar(cliente, cabecalho, "expirado").json()["message"] == "Sessão expirada. Faça login novamente."
    tokens = entrar(cliente, cabecalho, estado)
    estado.sessao["expirada"] = 1
    assert validar(cliente, cabecalho, tokens["token"]).json()["message"] == "Sessão expirada. Faça login novamente."
    assert "expirar_sessao" in nomes(estado)


def test_logout_revoga_o_access_token(cliente, cabecalho, estado):
    tokens = entrar(cliente, cabecalho, estado)
    resposta = cliente.post("/api/auth/logout", headers={**cabecalho, "Authorization": "Bearer " + tokens["token"]})
    assert resposta.json() == {"message": "Sessão encerrada."}
    # O JWT ainda não expirou, mas a sessão foi encerrada: não vale mais.
    assert validar(cliente, cabecalho, tokens["token"]).status_code == 401
    assert cliente.post("/api/auth/logout", headers=cabecalho).status_code == 401


def test_refresh_troca_o_par_de_tokens(cliente, cabecalho, estado):
    tokens = entrar(cliente, cabecalho, estado)
    resposta = cliente.post("/api/auth/refresh", json={"refreshToken": tokens["refreshToken"]}, headers=cabecalho)
    assert resposta.status_code == 200
    novos = resposta.json()
    assert novos["refreshToken"] != tokens["refreshToken"]
    assert validar(cliente, cabecalho, novos["token"]).status_code == 200


def test_reuso_de_refresh_encerra_a_sessao(cliente, cabecalho, estado):
    tokens = entrar(cliente, cabecalho, estado)
    antigo = tokens["refreshToken"]
    novos = cliente.post("/api/auth/refresh", json={"refreshToken": antigo}, headers=cabecalho).json()

    reuso = cliente.post("/api/auth/refresh", json={"refreshToken": antigo}, headers=cabecalho)
    assert reuso.status_code == 401
    assert reuso.json()["message"] == "Sessão encerrada por segurança. Faça login novamente."
    assert estado.sessao["status"] == "ENCERRADA"
    # Nem o token roubado nem o legítimo funcionam mais.
    assert validar(cliente, cabecalho, novos["token"]).status_code == 401
    assert cliente.post("/api/auth/refresh", json={"refreshToken": novos["refreshToken"]}, headers=cabecalho).status_code == 401
    auditoria = [c for c in estado.chamadas if c[0] == "registrar_auditoria" and c[2]["acao"] == "REUSO_REFRESH_TOKEN"]
    assert auditoria


def test_access_nao_serve_como_refresh(cliente, cabecalho, estado):
    tokens = entrar(cliente, cabecalho, estado)
    resposta = cliente.post("/api/auth/refresh", json={"refreshToken": tokens["token"]}, headers=cabecalho)
    assert resposta.status_code == 401


# ------------------------------------------------------------------ OAuth2


def token_oauth(cliente, cabecalho, dados):
    return cliente.post(
        "/api/auth/token", data=dados,
        headers={**cabecalho, "Content-Type": "application/x-www-form-urlencoded"},
    )


def test_oauth2_password_e_refresh_token(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo()
    resposta = token_oauth(cliente, cabecalho, {
        "grant_type": "password", "username": "maria@exemplo.com", "password": "Senha@123"})
    assert resposta.status_code == 200
    corpo = resposta.json()
    assert set(corpo) == {"access_token", "token_type", "expires_in", "refresh_token"}
    assert corpo["token_type"] == "bearer"
    assert resposta.headers["cache-control"] == "no-store"

    renovado = token_oauth(cliente, cabecalho, {"grant_type": "refresh_token", "refresh_token": corpo["refresh_token"]})
    assert renovado.status_code == 200
    assert renovado.json()["refresh_token"] != corpo["refresh_token"]


def test_oauth2_erros_no_formato_do_padrao(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo()
    errada = token_oauth(cliente, cabecalho, {"grant_type": "password", "username": "maria@exemplo.com", "password": "x"})
    assert errada.status_code == 400
    assert errada.json()["error"] == "invalid_grant"
    assert token_oauth(cliente, cabecalho, {"grant_type": "client_credentials"}).json()["error"] == "unsupported_grant_type"
    json_em_vez_de_form = cliente.post("/api/auth/token", json={"grant_type": "password"}, headers=cabecalho)
    assert json_em_vez_de_form.json()["error"] == "invalid_request"


def test_confirmar_senha(cliente, cabecalho, estado):
    estado.usuario = usuario_ativo()
    ok = cliente.post("/interno/senha/confirmar", json={"usuarioId": 2, "senha": "Senha@123"}, headers=cabecalho)
    assert ok.json() == {"valida": True}
    errada = cliente.post("/interno/senha/confirmar", json={"usuarioId": 2, "senha": "x"}, headers=cabecalho)
    assert errada.status_code == 401
    assert errada.json()["errors"] == {"password": "Senha incorreta."}


# ----------------------------------------------------------------- proteção


def test_exige_chave_interna(cliente):
    assert cliente.post("/api/auth/login", json={}).status_code == 401
    assert cliente.post("/interno/sessao/validar", json={"token": "x"}, headers={"X-Chave-Interna": "y"}).status_code == 401


def test_recusa_origem_externa(cliente, cabecalho, monkeypatch):
    from app import config

    monkeypatch.setattr(config, "HOSTS_PERMITIDOS", {"127.0.0.1"})
    assert cliente.post("/api/auth/login", json={}, headers=cabecalho).status_code == 403


def test_erro_de_validacao_nao_devolve_a_senha(cliente, cabecalho):
    resposta = cliente.post(
        "/interno/senha/confirmar", json={"usuarioId": "abc", "senha": "SegredoSuper@1"}, headers=cabecalho
    )
    assert resposta.status_code == 400
    assert "SegredoSuper" not in resposta.text


def test_rota_inexistente_e_documentacao_desligada(cliente, cabecalho):
    assert cliente.get("/docs").status_code == 404
    assert cliente.post("/api/auth/admin", headers=cabecalho).status_code == 404
