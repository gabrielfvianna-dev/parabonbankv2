"""Rotas internas de JWT."""

from typing import Literal

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.servicos import jwt as jwt_servico

router = APIRouter(prefix="/interno/jwt", tags=["jwt"])


class PedidoAssinatura(BaseModel):
    model_config = ConfigDict(extra="forbid")
    clienteId: int = Field(gt=0)
    sessaoId: int = Field(gt=0)
    tipo: Literal["access", "refresh"]
    ttlSegundos: int = Field(gt=0)
    jti: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{43}$")


class RespostaAssinatura(BaseModel):
    token: str
    jti: str
    jtiHash: str
    expiraEm: int


class PedidoVerificacao(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(min_length=1, max_length=2048)
    tipo: Literal["access", "refresh"]


@router.post("/assinar", response_model=RespostaAssinatura)
async def assinar(pedido: PedidoAssinatura) -> RespostaAssinatura:
    return RespostaAssinatura(
        **jwt_servico.assinar(pedido.clienteId, pedido.sessaoId, pedido.tipo, pedido.ttlSegundos, pedido.jti)
    )


@router.post("/verificar")
async def verificar(pedido: PedidoVerificacao):
    try:
        return jwt_servico.verificar(pedido.token, pedido.tipo)
    except jwt_servico.TokenInvalido as erro:
        return JSONResponse(status_code=401, content={"message": "Token inválido.", "motivo": erro.motivo})
