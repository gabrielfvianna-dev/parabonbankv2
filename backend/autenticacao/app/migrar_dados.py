"""Cifra os dados em texto puro que já estão no banco (uso único, entre as migrações 002 e 003).

Pré-requisitos:
  - database/001_seguranca_estrutura.sql executado;
  - serviço de criptografia rodando (python -m app.main em backend/criptografia).

Uso (com um usuário administrador do banco, só para este comando):
  $env:DB_USER="root"; $env:DB_PASSWORD="<senha>"; .venv\\Scripts\\python -m app.migrar_dados

Pode ser executado mais de uma vez: só processa registros ainda sem cifra.
Nenhum dado pessoal é impresso na tela.
"""

import re
import sys

import pymysql

from app import cripto
from app.banco import transacao
from app.erros import ErroApi

LOTE = 200


def _normalizar_chave_pix(tipo: str, chave: str) -> str:
    """Mesma forma usada no cadastro de chaves: e-mail e aleatória em minúsculas, CPF só dígitos."""
    if tipo in ("EMAIL", "ALEATORIA"):
        return chave.strip().lower()
    if tipo in ("CPF", "CNPJ"):
        return re.sub(r"\D", "", chave)
    return chave.strip()


def _clientes() -> int:
    total = 0
    while True:
        with transacao() as cur:
            cur.execute(
                "SELECT id, cpf, email, telefone FROM cliente WHERE cpf_hash IS NULL ORDER BY id LIMIT %s",
                (LOTE,),
            )
            linhas = cur.fetchall()
            for linha in linhas:
                campos = {"cpf": re.sub(r"\D", "", linha["cpf"]), "email": linha["email"].strip().lower()}
                if linha["telefone"]:
                    campos["telefone"] = re.sub(r"\D", "", linha["telefone"])
                cifrados, indices = cripto.proteger(campos, indexar=["cpf", "email"])
                cur.execute(
                    """UPDATE cliente SET cpf_hash = %s, cpf_cifrado = %s, email_hash = %s,
                              email_cifrado = %s, telefone_cifrado = %s
                        WHERE id = %s""",
                    (indices["cpf"], cifrados["cpf"], indices["email"], cifrados["email"],
                     cifrados.get("telefone"), linha["id"]),
                )
        total += len(linhas)
        if len(linhas) < LOTE:
            return total


def _chaves_pix() -> int:
    total = 0
    while True:
        with transacao() as cur:
            cur.execute(
                "SELECT id, tipo_chave, chave FROM chave_pix WHERE chave_hash IS NULL ORDER BY id LIMIT %s",
                (LOTE,),
            )
            linhas = cur.fetchall()
            for linha in linhas:
                valor = _normalizar_chave_pix(linha["tipo_chave"], linha["chave"])
                cifrados, indices = cripto.proteger({"chave_pix": valor}, indexar=["chave_pix"])
                cur.execute(
                    "UPDATE chave_pix SET chave_hash = %s, chave_cifrada = %s WHERE id = %s",
                    (indices["chave_pix"], cifrados["chave_pix"], linha["id"]),
                )
        total += len(linhas)
        if len(linhas) < LOTE:
            return total


def _pix() -> int:
    total = 0
    while True:
        with transacao() as cur:
            cur.execute(
                """SELECT id, chave_destino FROM pix
                    WHERE chave_destino IS NOT NULL AND chave_destino_cifrada IS NULL
                    ORDER BY id LIMIT %s""",
                (LOTE,),
            )
            linhas = cur.fetchall()
            for linha in linhas:
                cifrados, _ = cripto.proteger({"chave_pix": linha["chave_destino"]}, indexar=[])
                cur.execute(
                    "UPDATE pix SET chave_destino_cifrada = %s WHERE id = %s",
                    (cifrados["chave_pix"], linha["id"]),
                )
        total += len(linhas)
        if len(linhas) < LOTE:
            return total


def main() -> None:
    try:
        clientes = _clientes()
        chaves = _chaves_pix()
        pix = _pix()
    except pymysql.err.OperationalError as erro:
        sys.exit(f"Erro no banco ({erro.args[0]}). Execute antes database/001_seguranca_estrutura.sql "
                 "e confira DB_USER/DB_PASSWORD.")
    except ErroApi:
        sys.exit("O serviço de criptografia não respondeu. Inicie-o (backend/criptografia) e rode de novo.")
    except pymysql.err.IntegrityError as erro:
        sys.exit(f"Dado duplicado encontrado ao cifrar ({erro.args[0]}). Corrija os registros repetidos e rode de novo.")
    print(f"Cifrados: {clientes} cliente(s), {chaves} chave(s) Pix, {pix} Pix.")
    print("Próximo passo: executar database/003_remover_texto_puro.sql.")


if __name__ == "__main__":
    main()
