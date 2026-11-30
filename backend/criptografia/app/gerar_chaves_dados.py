"""Gera as chaves de cifra de dados (AES-256) e de índice (HMAC) e grava no .env.

Uso: python -m app.gerar_chaves_dados
Não sobrescreve chaves existentes. Para rotacionar a chave de cifra:
python -m app.gerar_chaves_dados --nova-versao
"""

import base64
import os
import re
import sys
from pathlib import Path

ENV = Path(__file__).resolve().parent.parent / ".env"


def _nova() -> str:
    return base64.b64encode(os.urandom(32)).decode()


def _ler() -> dict[str, str]:
    valores = {}
    if ENV.is_file():
        for linha in ENV.read_text(encoding="utf-8").splitlines():
            if "=" in linha and not linha.lstrip().startswith("#"):
                nome, valor = linha.split("=", 1)
                valores[nome.strip()] = valor.strip()
    return valores


def _gravar(alteracoes: dict[str, str]) -> None:
    linhas = ENV.read_text(encoding="utf-8").splitlines() if ENV.is_file() else []
    restantes = dict(alteracoes)
    for i, linha in enumerate(linhas):
        nome = linha.split("=", 1)[0].strip()
        if nome in restantes and not linha.lstrip().startswith("#"):
            linhas[i] = f"{nome}={restantes.pop(nome)}"
    linhas += [f"{nome}={valor}" for nome, valor in restantes.items()]
    ENV.write_text("\n".join(linhas) + "\n", encoding="utf-8")


def main() -> None:
    atuais = _ler()
    nova_versao = "--nova-versao" in sys.argv

    if atuais.get("DADOS_CHAVES") and not nova_versao:
        sys.exit("As chaves de dados já existem no .env. Nada foi alterado.")

    alteracoes = {}
    if nova_versao and atuais.get("DADOS_CHAVES"):
        versoes = [int(v) for v in re.findall(r"v(\d+):", atuais["DADOS_CHAVES"])]
        versao = f"v{max(versoes) + 1}"
        alteracoes["DADOS_CHAVES"] = f"{atuais['DADOS_CHAVES']},{versao}:{_nova()}"
    else:
        versao = "v1"
        alteracoes["DADOS_CHAVES"] = f"{versao}:{_nova()}"
    alteracoes["DADOS_CHAVE_ATUAL"] = versao

    if not atuais.get("INDICE_CHAVE"):
        # A chave de índice não é rotacionada: trocá-la exige recalcular todos os índices.
        alteracoes["INDICE_CHAVE"] = _nova()

    _gravar(alteracoes)
    print(f"Chaves gravadas em {ENV} (versão atual: {versao}). Guarde uma cópia segura do .env.")


if __name__ == "__main__":
    main()
