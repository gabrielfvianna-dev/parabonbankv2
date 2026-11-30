"""Serviço interno de criptografia do Parabon Bank.

Chamado somente pela API Node.js, na mesma máquina.
Execução: python -m app.main
"""

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import config
from app.rotas import codigo, dados, jwt, senha, token
from app.servicos import dados as dados_servico
from app.servicos import jwt as jwt_servico
from app.seguranca.chave_interna import exigir_chave_interna

log = logging.getLogger("criptografia")


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    config.validar()
    jwt_servico.carregar_chaves()
    dados_servico.carregar_chaves()
    yield


app = FastAPI(
    title="Parabon Bank - Criptografia",
    lifespan=ciclo_de_vida,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.middleware("http")
async def proteger(request: Request, chamar_proximo):
    # Aceita somente chamadas da própria máquina.
    origem = request.client.host if request.client else ""
    if origem not in config.HOSTS_PERMITIDOS:
        return JSONResponse(status_code=403, content={"message": "Acesso negado."})

    # Recusa corpos grandes antes de ler.
    tamanho = request.headers.get("content-length")
    if tamanho is not None and (not tamanho.isdigit() or int(tamanho) > config.MAX_CORPO_BYTES):
        return JSONResponse(status_code=413, content={"message": "Requisição muito grande."})

    resposta = await chamar_proximo(request)
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.exception_handler(StarletteHTTPException)
async def erro_http(request: Request, erro: StarletteHTTPException) -> JSONResponse:
    mensagem = erro.detail if erro.status_code < 500 else "Erro interno."
    if erro.status_code == 404:
        mensagem = "Rota não encontrada."
    return JSONResponse(status_code=erro.status_code, content={"message": mensagem})


@app.exception_handler(RequestValidationError)
async def erro_validacao(request: Request, erro: RequestValidationError) -> JSONResponse:
    # Não devolve o conteúdo recebido, que pode conter a senha.
    return JSONResponse(status_code=400, content={"message": "Dados inválidos."})


@app.exception_handler(Exception)
async def erro_inesperado(request: Request, erro: Exception) -> JSONResponse:
    log.error("erro inesperado: %s", type(erro).__name__)
    return JSONResponse(status_code=500, content={"message": "Erro interno."})


@app.get("/interno/saude")
async def saude() -> dict:
    return {"status": "ok"}


app.include_router(senha.router, dependencies=[Depends(exigir_chave_interna)])
app.include_router(token.router, dependencies=[Depends(exigir_chave_interna)])
app.include_router(jwt.router, dependencies=[Depends(exigir_chave_interna)])
app.include_router(dados.router, dependencies=[Depends(exigir_chave_interna)])
app.include_router(codigo.router, dependencies=[Depends(exigir_chave_interna)])


if __name__ == "__main__":
    import uvicorn

    config.validar()
    # proxy_headers=False: o endereço de quem chama nunca vem de cabeçalho.
    uvicorn.run(
        app, host=config.HOST, port=config.PORTA, server_header=False, access_log=False, proxy_headers=False
    )
