"""Rotas internas de código de uso único (recuperação de senha)."""

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from app.servicos import codigo

router = APIRouter(prefix="/interno/codigo", tags=["codigo"])

Contexto = Field(min_length=1, max_length=128)


class PedidoGerar(BaseModel):
    model_config = ConfigDict(extra="forbid")
    contexto: str = Contexto
    digitos: int = Field(default=6, ge=4, le=10)


class PedidoConferir(BaseModel):
    model_config = ConfigDict(extra="forbid")
    contexto: str = Contexto
    codigo: str = Field(pattern=r"^\d{4,10}$")
    assinatura: str = Field(pattern=r"^[0-9a-f]{64}$")


@router.post("/gerar")
async def gerar(pedido: PedidoGerar):
    valor, assinatura = codigo.gerar(pedido.contexto, pedido.digitos)
    return {"codigo": valor, "assinatura": assinatura}


@router.post("/conferir")
async def conferir(pedido: PedidoConferir):
    return {"valido": codigo.conferir(pedido.contexto, pedido.codigo, pedido.assinatura)}
