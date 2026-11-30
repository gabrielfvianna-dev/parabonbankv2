"""Garante que somente a API Node.js chame o serviço."""

import hmac

from fastapi import Header, HTTPException, status

from app import config


async def exigir_chave_interna(x_chave_interna: str = Header(default="")) -> None:
    """Confere o cabeçalho X-Chave-Interna em tempo constante."""
    esperada = config.CHAVE_INTERNA.encode()
    recebida = x_chave_interna.encode()
    if not esperada or not hmac.compare_digest(recebida, esperada):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Não autorizado.")
