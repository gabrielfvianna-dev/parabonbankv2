"""Criptografia de dados pessoais guardados no banco (CPF, e-mail, telefone, chave Pix).

- Cifra: AES-256-GCM, nonce aleatório de 96 bits, e o nome do campo como dado
  associado (um CPF cifrado não pode ser colado na coluna de e-mail).
  Formato gravado: "<versão>:<base64(nonce + texto cifrado + tag)>".
- Índice cego: HMAC-SHA256 com chave própria, para buscar e garantir UNIQUE
  sem guardar o valor em texto puro.
- Rotação: várias chaves de cifra por versão; a atual cifra, todas decifram.
"""

import base64
import hashlib
import hmac
import os
import re

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app import config

_CAMPO = re.compile(r"^[a-z_]{1,40}$")

_chaves: dict[str, AESGCM] = {}
_versao_atual = ""
_chave_indice = b""


class DadoInvalido(Exception):
    pass


def _decodificar(texto: str, nome: str) -> bytes:
    try:
        chave = base64.b64decode(texto, validate=True)
    except ValueError as erro:
        raise RuntimeError(f"{nome} não está em base64.") from erro
    if len(chave) != 32:
        raise RuntimeError(f"{nome} deve ter 32 bytes (256 bits).")
    return chave


def carregar_chaves() -> None:
    """DADOS_CHAVES = "v1:<base64>,v2:<base64>"; DADOS_CHAVE_ATUAL = "v2"; INDICE_CHAVE = "<base64>"."""
    global _versao_atual, _chave_indice
    chaves = {}
    for item in config.DADOS_CHAVES:
        versao, _, valor = item.partition(":")
        if not re.fullmatch(r"v\d{1,4}", versao):
            raise RuntimeError("Versão de chave inválida em DADOS_CHAVES (use v1, v2...).")
        chaves[versao] = AESGCM(_decodificar(valor, f"DADOS_CHAVES[{versao}]"))
    if config.DADOS_CHAVE_ATUAL not in chaves:
        raise RuntimeError("DADOS_CHAVE_ATUAL não está em DADOS_CHAVES.")
    indice = _decodificar(config.INDICE_CHAVE, "INDICE_CHAVE")
    _chaves.clear()
    _chaves.update(chaves)
    _versao_atual = config.DADOS_CHAVE_ATUAL
    _chave_indice = indice


def _garantir() -> None:
    if not _chaves:
        carregar_chaves()


def _aad(campo: str) -> bytes:
    if not _CAMPO.fullmatch(campo):
        raise DadoInvalido("Nome de campo inválido.")
    return f"parabon:{campo}".encode()


def cifrar(campo: str, valor: str) -> str:
    _garantir()
    nonce = os.urandom(12)
    cifrado = _chaves[_versao_atual].encrypt(nonce, valor.encode("utf-8"), _aad(campo))
    return f"{_versao_atual}:{base64.b64encode(nonce + cifrado).decode()}"


def decifrar(campo: str, cifrado: str) -> str:
    _garantir()
    versao, _, corpo = cifrado.partition(":")
    chave = _chaves.get(versao)
    if chave is None:
        raise DadoInvalido("Versão de chave desconhecida.")
    try:
        bruto = base64.b64decode(corpo, validate=True)
        return chave.decrypt(bruto[:12], bruto[12:], _aad(campo)).decode("utf-8")
    except (ValueError, InvalidTag) as erro:
        raise DadoInvalido("Dado corrompido ou adulterado.") from erro


def indice(campo: str, valor: str) -> str:
    """Mesmo valor -> mesmo índice; sem a chave, o índice não revela o valor."""
    _garantir()
    mensagem = _aad(campo) + b"\x00" + valor.encode("utf-8")
    return hmac.new(_chave_indice, mensagem, hashlib.sha256).hexdigest()


def precisa_recifrar(cifrado: str) -> bool:
    """True quando o dado foi cifrado com uma chave antiga."""
    _garantir()
    return cifrado.partition(":")[0] != _versao_atual
