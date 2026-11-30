"""Conexão com o MySQL. Toda consulta usa parâmetros (%s), nunca concatenação."""

from contextlib import contextmanager

import pymysql
from pymysql.cursors import DictCursor

from app import config


def _conectar() -> pymysql.connections.Connection:
    return pymysql.connect(
        **config.DB,
        charset="utf8mb4",
        cursorclass=DictCursor,
        autocommit=False,
        connect_timeout=5,
    )


@contextmanager
def transacao():
    """Abre uma conexão, executa tudo numa transação e faz COMMIT ou ROLLBACK."""
    conexao = _conectar()
    try:
        with conexao.cursor() as cursor:
            yield cursor
        conexao.commit()
    except Exception:
        conexao.rollback()
        raise
    finally:
        conexao.close()
