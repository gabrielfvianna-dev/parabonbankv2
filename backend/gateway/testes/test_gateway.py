"""O gateway é testado com os serviços de autenticação e de módulos simulados."""

import httpx
import pytest
from fastapi.testclient import TestClient

from app import config, main

AUTH_CHAVE = "chave-auth-de-teste-com-mais-de-32-caracteres"
API_CHAVE = "chave-api-de-teste-com-mais-de-32-caracteres"
TOKEN = "t" * 43


class Registro:
    def __init__(self):
        self.auth = []
        self.api = []
        self.auth_fora = False


@pytest.fixture
def reg(monkeypatch):
    monkeypatch.setattr(config, "AUTH_CHAVE", AUTH_CHAVE)
    monkeypatch.setattr(config, "API_CHAVE", API_CHAVE)
    monkeypatch.setattr(config, "PERMITIR_HTTP", True)
    monkeypatch.setattr(main, "_limitador", main.Limitador())
    return Registro()


@pytest.fixture
def cliente(reg):
    def auth(request: httpx.Request) -> httpx.Response:
        if reg.auth_fora:
            raise httpx.ConnectError("fora do ar")
        reg.auth.append(request)
        if request.url.path == "/interno/sessao/validar":
            if TOKEN.encode() in request.content:
                return httpx.Response(200, json={"sessaoId": 5, "clienteId": 1, "usuarioId": 2})
            return httpx.Response(401, json={"message": "Sessão inválida. Faça login novamente."})
        if request.url.path == "/interno/saude":
            return httpx.Response(200, json={"status": "ok"})
        return httpx.Response(200, json={"rota": request.url.path})

    def api(request: httpx.Request) -> httpx.Response:
        reg.api.append(request)
        return httpx.Response(200, json={"rota": request.url.path})

    with TestClient(main.app) as c:
        main._clientes["auth"] = httpx.AsyncClient(base_url="http://auth", transport=httpx.MockTransport(auth))
        main._clientes["api"] = httpx.AsyncClient(base_url="http://api", transport=httpx.MockTransport(api))
        yield c


def test_login_vai_para_autenticacao_com_chave_e_ip(cliente, reg):
    resposta = cliente.post(
        "/api/auth/login",
        json={"identifier": "a@b.com", "password": "x"},
        headers={"X-Cliente-Id": "999", "X-Chave-Interna": "forjada"},
    )
    assert resposta.json() == {"rota": "/api/auth/login"}
    enviado = reg.auth[0]
    assert enviado.headers["x-chave-interna"] == AUTH_CHAVE  # a forjada foi trocada
    assert enviado.headers["x-forwarded-for"] == "testclient"
    assert "x-cliente-id" not in enviado.headers
    assert reg.api == []


def test_cadastro_tambem_vai_para_autenticacao(cliente, reg):
    assert cliente.post("/api/auth/cadastro", json={}).json() == {"rota": "/api/auth/cadastro"}


def test_rota_protegida_sem_token(cliente, reg):
    resposta = cliente.get("/api/clientes/me")
    assert resposta.status_code == 401
    assert reg.api == []


def test_rota_protegida_com_token_invalido(cliente, reg):
    resposta = cliente.get("/api/clientes/me", headers={"Authorization": "Bearer outro"})
    assert resposta.status_code == 401
    assert reg.api == []


def test_rota_protegida_repassa_identidade_conferida(cliente, reg):
    resposta = cliente.get(
        "/api/contas/10/extrato?limit=50",
        headers={"Authorization": "Bearer " + TOKEN, "X-Cliente-Id": "999"},
    )
    assert resposta.json() == {"rota": "/api/contas/10/extrato"}
    enviado = reg.api[0]
    assert enviado.url.query == b"limit=50"
    assert enviado.headers["x-cliente-id"] == "1"  # vem da sessão, não do app
    assert enviado.headers["x-usuario-id"] == "2"
    assert enviado.headers["x-chave-gateway"] == API_CHAVE
    assert "authorization" not in enviado.headers  # o token não sai do gateway


def test_todas_as_rotas_do_front_chegam_ao_destino_certo(cliente, reg):
    auth = {"Authorization": "Bearer " + TOKEN}
    cliente.post("/api/auth/cadastro", json={})
    cliente.post("/api/auth/login", json={})
    cliente.get("/api/clientes/me", headers=auth)
    cliente.get("/api/contas/10/extrato?limit=50", headers=auth)
    cliente.get("/api/pix/chaves", headers=auth)
    cliente.post("/api/pix/chaves", json={"keyType": "CPF"}, headers=auth)
    cliente.delete("/api/pix/chaves/3", headers=auth)
    cliente.post("/api/pix/consultar-chave", json={"key": "x"}, headers=auth)
    cliente.post("/api/pix/enviar", json={}, headers=auth)

    no_auth = [r.url.path for r in reg.auth if r.url.path.startswith("/api/")]
    no_api = [(r.method, r.url.path) for r in reg.api]
    assert no_auth == ["/api/auth/cadastro", "/api/auth/login"]
    assert no_api == [
        ("GET", "/api/clientes/me"),
        ("GET", "/api/contas/10/extrato"),
        ("GET", "/api/pix/chaves"),
        ("POST", "/api/pix/chaves"),
        ("DELETE", "/api/pix/chaves/3"),
        ("POST", "/api/pix/consultar-chave"),
        ("POST", "/api/pix/enviar"),
    ]


def test_rotas_internas_nao_sao_publicas(cliente, reg):
    assert cliente.post("/interno/sessao/validar", json={"token": TOKEN}).status_code == 404
    assert cliente.get("/api/%2e%2e/interno/saude").status_code == 404
    assert reg.auth == []


def test_limite_de_login_por_ip(cliente, reg, monkeypatch):
    monkeypatch.setattr(config, "LIMITE_AUTH", (3, 900))
    codigos = [cliente.post("/api/auth/login", json={}).status_code for _ in range(4)]
    assert codigos == [200, 200, 200, 429]
    assert len([r for r in reg.auth if r.url.path == "/api/auth/login"]) == 3


def test_corpo_grande(cliente, reg):
    resposta = cliente.post(
        "/api/auth/login", content=b"x" * (11 * 1024), headers={"Content-Type": "application/json"}
    )
    assert resposta.status_code == 413
    assert reg.auth == []


def test_servico_fora_do_ar(cliente, reg):
    reg.auth_fora = True
    assert cliente.post("/api/auth/login", json={}).status_code == 502


def test_cabecalhos_de_seguranca_e_health(cliente):
    resposta = cliente.get("/api/health")
    assert resposta.json() == {"status": "ok"}
    assert resposta.headers["x-content-type-options"] == "nosniff"
    assert resposta.headers["cache-control"] == "no-store"


def test_sessao_invalida_avisa_o_app_para_renovar(cliente, reg):
    resposta = cliente.get("/api/clientes/me", headers={"Authorization": "Bearer outro"})
    assert resposta.status_code == 401
    assert resposta.headers["www-authenticate"] == 'Bearer error="invalid_token"'
    # Sem token não há o que renovar.
    assert "www-authenticate" not in cliente.get("/api/clientes/me").headers


def test_jwt_longo_e_repassado_inteiro(cliente, reg):
    longo = "x" * 600
    cliente.get("/api/clientes/me", headers={"Authorization": "Bearer " + longo})
    assert longo.encode() in reg.auth[0].content


def test_refresh_e_token_vao_para_autenticacao_com_limite(cliente, reg, monkeypatch):
    monkeypatch.setattr(config, "LIMITE_REFRESH", (2, 900))
    codigos = [cliente.post("/api/auth/refresh", json={}).status_code for _ in range(3)]
    assert codigos == [200, 200, 429]
    resposta = cliente.post(
        "/api/auth/token", content=b"grant_type=password",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert resposta.json() == {"rota": "/api/auth/token"}
    assert reg.auth[-1].headers["content-type"] == "application/x-www-form-urlencoded"


def test_https_obrigatorio(monkeypatch):
    monkeypatch.setattr(config, "AUTH_CHAVE", AUTH_CHAVE)
    monkeypatch.setattr(config, "API_CHAVE", API_CHAVE)
    monkeypatch.setattr(config, "TLS_CERT", "")
    monkeypatch.setattr(config, "TLS_CHAVE", "")
    monkeypatch.setattr(config, "PERMITIR_HTTP", False)
    monkeypatch.setattr(config, "CONFIAR_PROXY", False)
    with pytest.raises(RuntimeError, match="HTTPS"):
        config.validar()


def test_tentativa_suspeita_vai_para_o_log(cliente, reg, monkeypatch, caplog):
    monkeypatch.setattr(config, "LIMITE_AUTH", (1, 900))
    cliente.post("/api/auth/login", json={})
    cliente.post("/api/auth/login", json={})
    cliente.get("/api/clientes/me", headers={"Authorization": "Bearer adulterado"})
    texto = caplog.text
    assert "limite 'auth' excedido" in texto
    assert "token inválido" in texto
    assert "adulterado" not in texto  # o token nunca vai para o log
