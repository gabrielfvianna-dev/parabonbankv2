"""Rotas internas para cifrar, decifrar e indexar dados pessoais."""

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.servicos import dados

router = APIRouter(prefix="/interno/dados", tags=["dados"])

Valor = Field(max_length=255)


class PedidoProteger(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campos: dict[str, str] = Field(min_length=1, max_length=10)
    indexar: list[str] = Field(default_factory=list, max_length=10)


class PedidoAbrir(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campos: dict[str, str] = Field(min_length=1, max_length=10)


class PedidoIndice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campos: dict[str, str] = Field(min_length=1, max_length=10)


def _invalido(mensagem: str) -> JSONResponse:
    return JSONResponse(status_code=400, content={"message": mensagem})


def _tamanhos_ok(campos: dict[str, str], limite: int) -> bool:
    return all(len(valor) <= limite for valor in campos.values())


@router.post("/proteger")
async def proteger(pedido: PedidoProteger):
    """Cifra cada campo e, para os listados em "indexar", devolve também o índice cego."""
    if not _tamanhos_ok(pedido.campos, 255) or not set(pedido.indexar) <= set(pedido.campos):
        return _invalido("Dados inválidos.")
    try:
        return {
            "cifrados": {campo: dados.cifrar(campo, valor) for campo, valor in pedido.campos.items()},
            "indices": {campo: dados.indice(campo, pedido.campos[campo]) for campo in pedido.indexar},
        }
    except dados.DadoInvalido as erro:
        return _invalido(str(erro))


@router.post("/abrir")
async def abrir(pedido: PedidoAbrir):
    if not _tamanhos_ok(pedido.campos, 1200):
        return _invalido("Dados inválidos.")
    try:
        valores = {campo: dados.decifrar(campo, cifrado) for campo, cifrado in pedido.campos.items()}
    except dados.DadoInvalido:
        # 422: o dado existe, mas não pôde ser aberto (adulterado ou chave errada).
        return JSONResponse(status_code=422, content={"message": "Não foi possível abrir o dado."})
    precisa = [campo for campo, cifrado in pedido.campos.items() if dados.precisa_recifrar(cifrado)]
    return {"valores": valores, "recifrar": precisa}


class PedidoProtegerLote(BaseModel):
    """Vários valores do MESMO campo (ex.: as descrições de várias movimentações)."""
    model_config = ConfigDict(extra="forbid")
    campo: str = Field(min_length=1, max_length=40)
    valores: list[str] = Field(min_length=1, max_length=50)


class PedidoAbrirLote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campo: str = Field(min_length=1, max_length=40)
    cifrados: list[str | None] = Field(min_length=1, max_length=100)


@router.post("/proteger-lote")
async def proteger_lote(pedido: PedidoProtegerLote):
    """Cifra uma lista de valores de um mesmo campo, na mesma ordem."""
    if not all(len(valor) <= 255 for valor in pedido.valores):
        return _invalido("Dados inválidos.")
    try:
        return {"cifrados": [dados.cifrar(pedido.campo, valor) for valor in pedido.valores]}
    except dados.DadoInvalido as erro:
        return _invalido(str(erro))


@router.post("/abrir-lote")
async def abrir_lote(pedido: PedidoAbrirLote):
    """Decifra uma lista (ex.: o extrato inteiro de uma vez). Vazio continua vazio."""
    if not all(c is None or len(c) <= 1200 for c in pedido.cifrados):
        return _invalido("Dados inválidos.")
    try:
        valores = [None if c is None else dados.decifrar(pedido.campo, c) for c in pedido.cifrados]
    except dados.DadoInvalido:
        return JSONResponse(status_code=422, content={"message": "Não foi possível abrir o dado."})
    return {"valores": valores}


class PedidoDocumento(BaseModel):
    """Um texto grande (ex.: o contrato de empréstimo inteiro, em JSON)."""
    model_config = ConfigDict(extra="forbid")
    campo: str = Field(min_length=1, max_length=40)
    valor: str = Field(min_length=1, max_length=32 * 1024)


class PedidoAbrirDocumento(BaseModel):
    model_config = ConfigDict(extra="forbid")
    campo: str = Field(min_length=1, max_length=40)
    cifrado: str = Field(min_length=1, max_length=48 * 1024)


@router.post("/proteger-documento")
async def proteger_documento(pedido: PedidoDocumento):
    """Cifra um documento inteiro (AES-256-GCM) e devolve também o índice (HMAC) dele:
    o índice serve de "impressão digital" para provar depois que o documento não mudou."""
    try:
        return {
            "cifrado": dados.cifrar(pedido.campo, pedido.valor),
            "impressaoDigital": dados.indice(pedido.campo, pedido.valor),
        }
    except dados.DadoInvalido as erro:
        return _invalido(str(erro))


@router.post("/abrir-documento")
async def abrir_documento(pedido: PedidoAbrirDocumento):
    try:
        return {"valor": dados.decifrar(pedido.campo, pedido.cifrado)}
    except dados.DadoInvalido:
        return JSONResponse(status_code=422, content={"message": "Não foi possível abrir o dado."})


@router.post("/indice")
async def indice(pedido: PedidoIndice):
    if not _tamanhos_ok(pedido.campos, 255):
        return _invalido("Dados inválidos.")
    try:
        return {"indices": {campo: dados.indice(campo, valor) for campo, valor in pedido.campos.items()}}
    except dados.DadoInvalido as erro:
        return _invalido(str(erro))
