"""Serviço de autenticação do Parabon Bank (filho do serviço de criptografia).

Recebe as rotas /api/auth/* repassadas pelo gateway e as rotas /interno/*
usadas pelo gateway e pelos demais módulos. Não aceita acesso externo direto.
Execução: python -m app.main
"""

import hmac
import json
import logging
from contextlib import asynccontextmanager
from urllib.parse import parse_qs

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app import config, recuperacao, seguranca_conta, servicos
from app.erros import ErroApi

log = logging.getLogger("autenticacao")


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    config.validar()
    yield


app = FastAPI(
    title="Parabon Bank - Autenticação",
    lifespan=ciclo_de_vida,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


# ------------------------------------------------------------- proteção


@app.middleware("http")
async def proteger(request: Request, chamar_proximo):
    origem = request.client.host if request.client else ""
    if origem not in config.HOSTS_PERMITIDOS:
        return JSONResponse(status_code=403, content={"message": "Acesso negado."})

    tamanho = request.headers.get("content-length")
    if tamanho is not None and (not tamanho.isdigit() or int(tamanho) > config.MAX_CORPO_BYTES):
        return JSONResponse(status_code=413, content={"message": "Requisição muito grande."})

    resposta = await chamar_proximo(request)
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


async def exigir_chave_interna(x_chave_interna: str = Header(default="")) -> None:
    esperada = config.CHAVE_INTERNA.encode()
    if not esperada or not hmac.compare_digest(x_chave_interna.encode(), esperada):
        raise ErroApi(401, "Não autorizado.")


def ip_do_cliente(request: Request) -> str | None:
    """IP real do usuário, informado pelo gateway (o único que chama este serviço)."""
    encaminhado = request.headers.get("x-forwarded-for", "")
    if encaminhado:
        return encaminhado.split(",")[-1].strip()[:45]
    return request.client.host if request.client else None


async def corpo_json(request: Request) -> dict:
    try:
        corpo = json.loads(await request.body() or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError) as erro:
        raise ErroApi(400, "JSON inválido.") from erro
    if not isinstance(corpo, dict):
        raise ErroApi(400, "JSON inválido.")
    return corpo


# ---------------------------------------------------------------- erros


@app.exception_handler(ErroApi)
async def erro_api(request: Request, erro: ErroApi) -> JSONResponse:
    return JSONResponse(status_code=erro.status, content=erro.corpo())


@app.exception_handler(RequestValidationError)
async def erro_validacao(request: Request, erro: RequestValidationError) -> JSONResponse:
    # Não devolve o conteúdo recebido, que pode conter a senha.
    return JSONResponse(status_code=400, content={"message": "Dados inválidos."})


@app.exception_handler(404)
async def nao_encontrada(request: Request, erro) -> JSONResponse:
    return JSONResponse(status_code=404, content={"message": "Rota não encontrada."})


@app.exception_handler(405)
async def metodo_invalido(request: Request, erro) -> JSONResponse:
    return JSONResponse(status_code=405, content={"message": "Método não permitido."})


@app.exception_handler(Exception)
async def erro_inesperado(request: Request, erro: Exception) -> JSONResponse:
    log.error("erro inesperado: %s", type(erro).__name__)
    return JSONResponse(status_code=500, content={"message": "Erro interno. Tente novamente mais tarde."})


# --------------------------------------------- rotas públicas (via gateway)

protegido = [Depends(exigir_chave_interna)]


@app.post("/api/auth/cadastro", status_code=201, dependencies=protegido)
def cadastro(request: Request, corpo: dict = Depends(corpo_json)):
    return servicos.cadastrar(corpo, ip_do_cliente(request))


@app.post("/api/auth/login", dependencies=protegido)
def login(request: Request, corpo: dict = Depends(corpo_json)):
    return servicos.login(corpo, ip_do_cliente(request))


# Segundo passo do login quando a conta tem autenticação em duas etapas.
@app.post("/api/auth/login/2fa", dependencies=protegido)
def login_2fa(request: Request, corpo: dict = Depends(corpo_json)):
    return servicos.login_segundo_passo(corpo, ip_do_cliente(request))


@app.post("/api/auth/refresh", dependencies=protegido)
def refresh(request: Request, corpo: dict = Depends(corpo_json)):
    return servicos.renovar(corpo.get("refreshToken"), ip_do_cliente(request))


@app.post("/api/auth/senha/esqueci", dependencies=protegido)
def esqueci_senha(request: Request, corpo: dict = Depends(corpo_json)):
    return recuperacao.pedir_codigo(corpo, ip_do_cliente(request))


@app.post("/api/auth/senha/redefinir", dependencies=protegido)
def redefinir_senha(request: Request, corpo: dict = Depends(corpo_json)):
    return recuperacao.redefinir(corpo, ip_do_cliente(request))


@app.post("/api/auth/logout", dependencies=protegido)
def logout(request: Request, authorization: str = Header(default="")):
    token = servicos.token_do_cabecalho(authorization)
    return servicos.logout(token, ip_do_cliente(request))


# OAuth2 (RFC 6749): grant_type=password e grant_type=refresh_token,
# corpo application/x-www-form-urlencoded e erros no formato do padrão.


def _erro_oauth(status: int, codigo: str, descricao: str) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content={"error": codigo, "error_description": descricao},
        headers={"Pragma": "no-cache"},
    )


@app.post("/api/auth/token", dependencies=protegido)
async def oauth2_token(request: Request):
    tipo = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if tipo != "application/x-www-form-urlencoded":
        return _erro_oauth(400, "invalid_request", "Use application/x-www-form-urlencoded.")
    try:
        campos = parse_qs((await request.body()).decode("utf-8"), keep_blank_values=True, max_num_fields=10)
    except (UnicodeDecodeError, ValueError):
        return _erro_oauth(400, "invalid_request", "Corpo inválido.")

    def campo(nome: str) -> str:
        valores = campos.get(nome) or [""]
        return valores[0]

    concessao = campo("grant_type")
    ip = ip_do_cliente(request)
    try:
        if concessao == "password":
            corpo = {"identifier": campo("username"), "password": campo("password")}
            resultado = await run_in_threadpool(servicos.login, corpo, ip)
            if resultado.get("twoFactorRequired"):
                return _erro_oauth(400, "invalid_grant", "Conta com autenticação em duas etapas: entre pelo app.")
        elif concessao == "refresh_token":
            resultado = await run_in_threadpool(servicos.renovar, campo("refresh_token"), ip)
        else:
            return _erro_oauth(400, "unsupported_grant_type", "Use password ou refresh_token.")
    except ErroApi as erro:
        if erro.status >= 500:
            return _erro_oauth(503, "temporarily_unavailable", erro.message)
        codigo = "invalid_request" if erro.status == 400 else "invalid_grant"
        return _erro_oauth(400, codigo, erro.message)

    return JSONResponse(
        content={
            "access_token": resultado["token"],
            "token_type": "bearer",
            "expires_in": resultado["expiresIn"],
            "refresh_token": resultado["refreshToken"],
        },
        headers={"Pragma": "no-cache"},
    )


# ------------------------------------------- rotas internas (gateway/módulos)


class PedidoSessao(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(min_length=1, max_length=2048)


class PedidoConfirmacao(BaseModel):
    model_config = ConfigDict(extra="forbid")
    usuarioId: int = Field(gt=0)
    senha: str = Field(min_length=1, max_length=128)


@app.post("/interno/sessao/validar", dependencies=protegido)
def validar_sessao(pedido: PedidoSessao):
    return servicos.validar_sessao(pedido.token)


@app.post("/interno/senha/confirmar", dependencies=protegido)
def confirmar_senha(request: Request, pedido: PedidoConfirmacao):
    return servicos.confirmar_senha(pedido.usuarioId, pedido.senha, ip_do_cliente(request))


# --------------------------------------- Configurações (exigem a sessão da própria pessoa)
#   GET  /api/auth/2fa                      situação da autenticação em duas etapas
#   POST /api/auth/2fa/iniciar              { password }        -> chave + link para o app autenticador
#   POST /api/auth/2fa/confirmar            { code }            -> ativa + 8 códigos de reserva
#   POST /api/auth/2fa/desativar            { password, code }
#   POST /api/auth/2fa/codigos              { password, code }  -> novos códigos de reserva
#   POST /api/auth/senha/trocar             { currentPassword, newPassword, confirmPassword }
#   GET  /api/auth/sessoes                  aparelhos conectados
#   POST /api/auth/sessoes/{id}/encerrar    desconecta um aparelho
#   POST /api/auth/sessoes/encerrar-outras  desconecta todos menos este
#   POST /api/auth/contato                  { email, phone, password }


def _sessao(authorization: str) -> dict:
    return servicos.validar_sessao(servicos.token_do_cabecalho(authorization))


@app.get("/api/auth/2fa", dependencies=protegido)
def status_2fa(authorization: str = Header(default="")):
    return seguranca_conta.status_2fa(_sessao(authorization))


@app.post("/api/auth/2fa/iniciar", dependencies=protegido)
def iniciar_2fa(request: Request, corpo: dict = Depends(corpo_json), authorization: str = Header(default="")):
    return seguranca_conta.iniciar_2fa(_sessao(authorization), corpo, ip_do_cliente(request))


@app.post("/api/auth/2fa/confirmar", dependencies=protegido)
def confirmar_2fa(request: Request, corpo: dict = Depends(corpo_json), authorization: str = Header(default="")):
    return seguranca_conta.confirmar_2fa(_sessao(authorization), corpo, ip_do_cliente(request))


@app.post("/api/auth/2fa/desativar", dependencies=protegido)
def desativar_2fa(request: Request, corpo: dict = Depends(corpo_json), authorization: str = Header(default="")):
    return seguranca_conta.desativar_2fa(_sessao(authorization), corpo, ip_do_cliente(request))


@app.post("/api/auth/2fa/codigos", dependencies=protegido)
def codigos_2fa(request: Request, corpo: dict = Depends(corpo_json), authorization: str = Header(default="")):
    return seguranca_conta.novos_codigos(_sessao(authorization), corpo, ip_do_cliente(request))


@app.post("/api/auth/senha/trocar", dependencies=protegido)
def trocar_senha(request: Request, corpo: dict = Depends(corpo_json), authorization: str = Header(default="")):
    return seguranca_conta.trocar_senha(_sessao(authorization), corpo, ip_do_cliente(request))


@app.get("/api/auth/sessoes", dependencies=protegido)
def listar_sessoes(authorization: str = Header(default="")):
    return seguranca_conta.sessoes(_sessao(authorization))


@app.post("/api/auth/sessoes/encerrar-outras", dependencies=protegido)
def encerrar_outras(request: Request, authorization: str = Header(default="")):
    return seguranca_conta.encerrar_outras(_sessao(authorization), ip_do_cliente(request))


@app.post("/api/auth/sessoes/{sessao_id}/encerrar", dependencies=protegido)
def encerrar_sessao(sessao_id: int, request: Request, authorization: str = Header(default="")):
    return seguranca_conta.encerrar_sessao(_sessao(authorization), sessao_id, ip_do_cliente(request))


@app.post("/api/auth/contato", dependencies=protegido)
def alterar_contato(request: Request, corpo: dict = Depends(corpo_json), authorization: str = Header(default="")):
    return seguranca_conta.alterar_contato(_sessao(authorization), corpo, ip_do_cliente(request))


@app.get("/interno/saude")
def saude():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    config.validar()
    # proxy_headers=False: o X-Forwarded-For do gateway é só informativo (IP do cliente para
    # auditoria). Sem isso o uvicorn troca o endereço de quem chamou pelo IP do celular e a
    # trava de loopback recusa o próprio gateway.
    uvicorn.run(
        app, host=config.HOST, port=config.PORTA, server_header=False, access_log=False, proxy_headers=False
    )
