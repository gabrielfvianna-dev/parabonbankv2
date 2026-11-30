"""Cifra as descrições de movimentações e Pix que já existem (migração 005).

As descrições guardam nomes de pessoas ("Pix enviado para Maria..."). Depois desta etapa,
o texto fica só em descricao_cifrada (AES-256-GCM, feito pelo serviço de criptografia)
e a coluna antiga descricao fica vazia.

Executado pelo database/aplicar_005.ps1, com o usuário root (o único que pode alterar
movimentações antigas). Pode ser executado de novo: só mexe no que ainda não foi cifrado.
"""

from app import cripto
from app.banco import transacao

LOTE = 200

# tabela -> nome do campo na criptografia (o nome entra na cifra: uma descrição de Pix
# não pode ser colada numa movimentação, e vice-versa).
TABELAS = {"transacao": "transacao_descricao", "pix": "pix_descricao"}


def cifrar_tabela(tabela: str, campo: str) -> int:
    total = 0
    while True:
        with transacao() as cur:
            cur.execute(
                f"SELECT id, descricao FROM {tabela} "
                "WHERE descricao IS NOT NULL AND descricao_cifrada IS NULL ORDER BY id LIMIT %s",
                (LOTE,),
            )
            linhas = cur.fetchall()
            for linha in linhas:
                cifrados, _ = cripto.proteger({campo: linha["descricao"]}, indexar=[])
                cur.execute(
                    f"UPDATE {tabela} SET descricao_cifrada = %s, descricao = NULL WHERE id = %s",
                    (cifrados[campo], linha["id"]),
                )
        total += len(linhas)
        if len(linhas) < LOTE:
            return total


def main() -> None:
    for tabela, campo in TABELAS.items():
        quantidade = cifrar_tabela(tabela, campo)
        print(f"{tabela}: {quantidade} descrição(ões) cifrada(s).")


if __name__ == "__main__":
    main()
