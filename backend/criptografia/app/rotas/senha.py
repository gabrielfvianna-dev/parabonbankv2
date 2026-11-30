"""Rotas internas de senha."""

import asyncio

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app import config
from app.servicos import senha

router = APIRouter(prefix="/interno/senha", tags=["senha"])

# Limita quantos hashes rodam ao mesmo tempo (cada um usa ARGON2_MEMORIA_KIB).
_limite = asyncio.Semaphore(config.MAX_SIMULTANEAS)


class PedidoHash(BaseModel):
    model_config = ConfigDict(extra="forbid")
    senha: str = Field(min_length=1, max_length=128)


class RespostaHash(BaseModel):
    hash: str


class PedidoVerificacao(BaseModel):
    model_config = ConfigDict(extra="forbid")
    senha: str = Field(min_length=1, max_length=128)
    hash: str | None = Field(default=None, max_length=255)


class RespostaVerificacao(BaseModel):
    valida: bool
    novoHash: str | None


@router.post("/hash", response_model=RespostaHash)
async def gerar_hash(pedido: PedidoHash) -> RespostaHash:
    async with _limite:
        resultado = await run_in_threadpool(senha.gerar_hash, pedido.senha)
    return RespostaHash(hash=resultado)


@router.post("/verificar", response_model=RespostaVerificacao)
async def verificar(pedido: PedidoVerificacao) -> RespostaVerificacao:
    async with _limite:
        valida, novo_hash = await run_in_threadpool(senha.verificar, pedido.senha, pedido.hash)
    return RespostaVerificacao(valida=valida, novoHash=novo_hash)
