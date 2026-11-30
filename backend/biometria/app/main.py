"""Serviço interno de biometria facial do Parabon Bank (porta 8003).

Chamado somente pelos módulos Node, na mesma máquina, com a chave interna.
Execução: python -m app.main

Rotas (todas internas):
  POST /interno/rosto/cadastrar  { fotos: [frente, lado, outro lado] }      -> { template, impressao, qualidade }
  POST /interno/rosto/verificar  { fotos: [frente, virado], template, impressao } -> { confere, semelhanca }
  GET  /interno/saude

Privacidade (LGPD): as fotos ficam só na memória durante o pedido e são descartadas; nada é gravado
em disco nem em log. A assinatura do rosto só sai daqui cifrada.
"""

import asyncio
import hmac
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import config, cripto, rosto

log = logging.getLogger("biometria")
_vagas = asyncio.Semaphore(config.MAX_SIMULTANEAS)


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    config.validar()
    rosto.carregar_modelos()
    yield


app = FastAPI(title="Parabon Bank - Biometria", lifespan=ciclo_de_vida, docs_url=None, redoc_url=None, openapi_url=None)


async def exigir_chave_interna(x_chave_interna: str = Header(default="")) -> None:
    """Confere o cabeçalho X-Chave-Interna em tempo constante."""
    if not config.CHAVE_INTERNA or not hmac.compare_digest(x_chave_interna.encode(), config.CHAVE_INTERNA.encode()):
        raise HTTPException(status_code=401, detail="Não autorizado.")


@app.middleware("http")
async def proteger(request: Request, chamar_proximo):
    # Só a própria máquina, e corpo de no máximo 4 MB (lido antes de processar).
    origem = request.client.host if request.client else ""
    if origem not in config.HOSTS_PERMITIDOS:
        return JSONResponse(status_code=403, content={"message": "Acesso negado."})
    tamanho = request.headers.get("content-length")
    if tamanho is not None and (not tamanho.isdigit() or int(tamanho) > config.MAX_CORPO_BYTES):
        return JSONResponse(status_code=413, content={"message": "Fotos grandes demais."})
    resposta = await chamar_proximo(request)
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.exception_handler(StarletteHTTPException)
async def erro_http(request: Request, erro: StarletteHTTPException) -> JSONResponse:
    mensagem = erro.detail if erro.status_code < 500 else "Erro interno."
    return JSONResponse(status_code=erro.status_code, content={"message": "Rota não encontrada." if erro.status_code == 404 else mensagem})


@app.exception_handler(RequestValidationError)
async def erro_validacao(request: Request, erro: RequestValidationError) -> JSONResponse:
    # Nunca devolve o que chegou (são fotos de rosto).
    return JSONResponse(status_code=400, content={"message": "Dados inválidos."})


@app.exception_handler(rosto.FotoRuim)
async def foto_ruim(request: Request, erro: rosto.FotoRuim) -> JSONResponse:
    return JSONResponse(status_code=422, content={"message": str(erro)})


@app.exception_handler(cripto.CriptoIndisponivel)
async def sem_cripto(request: Request, erro: Exception) -> JSONResponse:
    return JSONResponse(status_code=503, content={"message": "Serviço temporariamente indisponível."})


@app.exception_handler(Exception)
async def erro_inesperado(request: Request, erro: Exception) -> JSONResponse:
    log.error("erro inesperado: %s", type(erro).__name__)
    return JSONResponse(status_code=500, content={"message": "Erro interno."})




class PedidoCadastro(BaseModel):
    model_config = ConfigDict(extra="forbid")
    fotos: list[str] = Field(min_length=3, max_length=3)


class PedidoVerificacao(BaseModel):
    model_config = ConfigDict(extra="forbid")
    fotos: list[str] = Field(min_length=2, max_length=2)
    template: str = Field(min_length=10, max_length=4000)
    impressao: str = Field(pattern=r"^[0-9a-f]{64}$")


@app.get("/interno/saude")
async def saude() -> dict:
    return {"status": "ok", "versao": config.VERSAO}


@app.post("/interno/rosto/cadastrar", dependencies=[Depends(exigir_chave_interna)])
async def cadastrar(pedido: PedidoCadastro) -> dict:
    async with _vagas:
        resultado = await asyncio.to_thread(rosto.cadastrar, pedido.fotos)
    template, impressao = await cripto.cifrar(rosto.para_texto(resultado["assinatura"]))
    return {"template": template, "impressao": impressao, "qualidade": resultado["qualidade"], "versao": config.VERSAO}


@app.post("/interno/rosto/verificar", dependencies=[Depends(exigir_chave_interna)])
async def verificar(pedido: PedidoVerificacao) -> dict:
    try:
        guardada = rosto.de_texto(await cripto.abrir(pedido.template, pedido.impressao))
    except ValueError:
        # Assinatura guardada foi alterada no banco: nunca confere.
        log.error("assinatura facial adulterada")
        return {"confere": False, "semelhanca": 0.0, "adulterada": True}
    async with _vagas:
        resultado = await asyncio.to_thread(rosto.verificar, pedido.fotos, guardada)
    return {**resultado, "adulterada": False}


if __name__ == "__main__":
    import uvicorn

    config.validar()
    # proxy_headers=False: o endereço de quem chama nunca vem de cabeçalho.
    uvicorn.run(app, host=config.HOST, port=config.PORTA, server_header=False, access_log=False, proxy_headers=False)
