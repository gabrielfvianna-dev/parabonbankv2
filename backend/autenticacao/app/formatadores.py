"""Converte linhas do banco para o JSON que o app espera (mesmos nomes de campo)."""

from datetime import date, datetime
from decimal import Decimal


def data_para_app(valor: date | None) -> str | None:
    return valor.strftime("%d-%m-%Y") if valor else None


def data_hora_para_app(valor: datetime | None) -> str | None:
    return valor.strftime("%Y-%m-%dT%H:%M:%S") if valor else None


def _numero(valor: Decimal | None) -> float | None:
    return None if valor is None else float(valor)


def cliente(linha: dict) -> dict:
    return {
        "id": int(linha["id"]),
        # PF = conta pessoal (CPF); PJ = conta empresarial (CNPJ, nome = razão social).
        "personType": linha.get("tipo_pessoa") or "PF",
        "fullName": linha["nome_completo"],
        "socialName": linha["nome_social"],
        "cpf": linha.get("cpf"),
        "cnpj": linha.get("cnpj"),
        "birthDate": data_para_app(linha["data_nascimento"]),
        "email": linha["email"],
        "phone": linha["telefone"],
        "status": linha["status"],
        "createdAt": data_hora_para_app(linha["data_cadastro"]),
        "lastAccessAt": data_hora_para_app(linha["ultimo_acesso"]),
    }


def conta(linha: dict | None) -> dict | None:
    if not linha:
        return None
    return {
        "id": int(linha["id"]),
        "bankCode": linha["codigo_banco"],
        "agency": linha["codigo_agencia"],
        "agencyDigit": linha["digito_agencia"],
        "accountNumber": linha["numero_conta"],
        "accountDigit": linha["digito"],
        "accountType": linha["tipo_conta"],
        "balance": _numero(linha["saldo"]),
        "overdraftLimit": _numero(linha["limite_cheque_especial"]),
        "status": linha["status"],
        "holderType": linha["tipo_titular"],
        "openedAt": data_hora_para_app(linha["data_abertura"]),
    }
