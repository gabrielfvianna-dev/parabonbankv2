"""Rotas internas de token de sessão."""

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.servicos import token

router = APIRouter(prefix="/interno/token", tags=["token"])


class RespostaToken(BaseModel):
    token: str
    tokenHash: str


class PedidoHashToken(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(max_length=64)


class RespostaHashToken(BaseModel):
    tokenHash: str


@router.post("/gerar", response_model=RespostaToken)
async def gerar() -> RespostaToken:
    valor, valor_hash = token.gerar()
    return RespostaToken(token=valor, tokenHash=valor_hash)


@router.post("/hash", response_model=RespostaHashToken)
async def calcular_hash(pedido: PedidoHashToken) -> RespostaHashToken:
    if not token.formato_valido(pedido.token):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Token inválido.")
    return RespostaHashToken(tokenHash=token.calcular_hash(pedido.token))
