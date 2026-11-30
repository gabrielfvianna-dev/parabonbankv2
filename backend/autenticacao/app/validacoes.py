"""Validação dos dados recebidos. Regras e mensagens iguais às do app (frontend/app/cadastro.js)."""

import re
from datetime import date

MENSAGENS = {
    "fullName": "Informe seu nome completo.",
    "cpf": "Informe um CPF válido.",
    "birthDate": "Informe uma data válida e tenha pelo menos 18 anos.",
    "email": "Informe um e-mail válido.",
    "phone": "Informe um telefone válido.",
    "password": "A senha deve ter 8–64 caracteres, com maiúscula, minúscula, número e caractere especial.",
    "confirmPassword": "As senhas não são iguais.",
    "pin": "O PIN deve ter 6 dígitos e não pode ser uma sequência ou repetição.",
    "confirmPin": "Os PINs não são iguais.",
    "terms": "Aceite os termos para continuar.",
    "personType": "Escolha o tipo de conta: pessoal (CPF) ou empresarial (CNPJ).",
}

# Conta empresarial (PJ): mesmos campos do cadastro, com outro significado.
MENSAGENS_PJ = {
    "fullName": "Informe a razão social da empresa.",
    "cnpj": "Informe um CNPJ válido.",
    "birthDate": "Informe a data de abertura da empresa (DD-MM-AAAA).",
}

TIPOS_PESSOA = ("PF", "PJ")

_EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def texto(valor) -> str:
    """Garante texto: o JSON pode trazer qualquer tipo."""
    return valor if isinstance(valor, str) else ""


def somente_numeros(valor) -> str:
    return re.sub(r"\D", "", texto(valor))


def cpf_valido(valor) -> bool:
    numeros = somente_numeros(valor)
    if len(numeros) != 11 or numeros == numeros[0] * 11:
        return False
    for tamanho in (9, 10):
        soma = sum(int(numeros[i]) * (tamanho + 1 - i) for i in range(tamanho))
        digito = (soma * 10) % 11 % 10
        if digito != int(numeros[tamanho]):
            return False
    return True


def normalizar_cnpj(valor) -> str:
    """Tira pontos, barra, traço e espaços e põe em maiúsculas: "12.ABC.345/01DE-35" -> "12ABC34501DE35"."""
    return re.sub(r"[\s./-]", "", texto(valor)).upper()


def cnpj_valido(valor) -> bool:
    """CNPJ numérico ou alfanumérico (formato da Receita Federal desde julho de 2026).

    12 caracteres (0-9 e A-Z) + 2 dígitos verificadores. Cada caractere vale seu código ASCII
    menos 48 (assim '0'..'9' valem 0..9 e 'A' vale 17), com os pesos de sempre do CNPJ.
    """
    cnpj = normalizar_cnpj(valor)
    if not re.fullmatch(r"[0-9A-Z]{12}\d{2}", cnpj) or cnpj == cnpj[0] * 14:
        return False
    valores = [ord(caractere) - 48 for caractere in cnpj]
    for tamanho, pesos in ((12, (5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)),
                           (13, (6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2))):
        resto = sum(v * p for v, p in zip(valores[:tamanho], pesos)) % 11
        digito = 0 if resto < 2 else 11 - resto
        if digito != valores[tamanho]:
            return False
    return True


def tipo_de_documento(valor) -> str | None:
    """Descobre o que foi digitado no login: "email", "cpf", "cnpj" ou None."""
    bruto = texto(valor).strip()
    if "@" in bruto:
        return "email"
    if cpf_valido(bruto) and len(somente_numeros(bruto)) == len(re.sub(r"[\s.-]", "", bruto)):
        return "cpf"
    if cnpj_valido(bruto):
        return "cnpj"
    return None


def email_valido(valor) -> bool:
    email = texto(valor)
    return len(email) <= 150 and bool(_EMAIL.fullmatch(email))


def nascimento_para_sql(valor) -> str | None:
    """Converte "DD-MM-AAAA" (app) para "AAAA-MM-DD" (MySQL). None se a data não existir."""
    data = texto(valor)
    if not re.fullmatch(r"\d{2}-\d{2}-\d{4}", data):
        return None
    dia, mes, ano = (int(parte) for parte in data.split("-"))
    try:
        return date(ano, mes, dia).isoformat()
    except ValueError:
        return None


def nascimento_valido(valor) -> bool:
    sql = nascimento_para_sql(valor)
    if not sql:
        return False
    nascimento = date.fromisoformat(sql)
    hoje = date.today()
    idade = hoje.year - nascimento.year - ((hoje.month, hoje.day) < (nascimento.month, nascimento.day))
    return idade >= 18 and nascimento.year >= 1900


def telefone_valido(valor) -> bool:
    return len(somente_numeros(valor)) in (10, 11)


def senha_valida(valor) -> bool:
    senha = texto(valor)
    return (
        8 <= len(senha) <= 64
        and re.search(r"[A-Z]", senha) is not None
        and re.search(r"[a-z]", senha) is not None
        and re.search(r"\d", senha) is not None
        and re.search(r"[^A-Za-z0-9]", senha) is not None
    )


def pin_valido(valor) -> bool:
    pin = texto(valor)
    if not re.fullmatch(r"\d{6}", pin) or pin == pin[0] * 6:
        return False
    return pin not in ("123456", "654321")


def abertura_valida(valor) -> bool:
    """Data de abertura da empresa: precisa existir e não pode ser no futuro."""
    sql = nascimento_para_sql(valor)
    if not sql:
        return False
    abertura = date.fromisoformat(sql)
    return 1800 <= abertura.year and abertura <= date.today()


def tipo_pessoa(corpo: dict) -> str | None:
    """PF (padrão, para o app antigo continuar funcionando) ou PJ. None se vier outra coisa."""
    valor = corpo.get("personType", "PF")
    return valor if valor in TIPOS_PESSOA else None


def validar_cadastro(corpo: dict) -> dict:
    """Retorna {campo: mensagem}; vazio quando está tudo certo."""
    erros = {}
    tipo = tipo_pessoa(corpo)
    if tipo is None:
        return {"personType": MENSAGENS["personType"]}
    nome = texto(corpo.get("fullName")).strip()
    if tipo == "PF":
        if not 3 <= len(nome) <= 150:
            erros["fullName"] = MENSAGENS["fullName"]
        if not cpf_valido(corpo.get("cpf")):
            erros["cpf"] = MENSAGENS["cpf"]
        if not nascimento_valido(corpo.get("birthDate")):
            erros["birthDate"] = MENSAGENS["birthDate"]
    else:
        if not 2 <= len(nome) <= 150:
            erros["fullName"] = MENSAGENS_PJ["fullName"]
        if not cnpj_valido(corpo.get("cnpj")):
            erros["cnpj"] = MENSAGENS_PJ["cnpj"]
        if not abertura_valida(corpo.get("birthDate")):
            erros["birthDate"] = MENSAGENS_PJ["birthDate"]
    if not email_valido(texto(corpo.get("email")).strip()):
        erros["email"] = MENSAGENS["email"]
    if not telefone_valido(corpo.get("phone")):
        erros["phone"] = MENSAGENS["phone"]
    if not senha_valida(corpo.get("password")):
        erros["password"] = MENSAGENS["password"]
    if texto(corpo.get("password")) != texto(corpo.get("confirmPassword")):
        erros["confirmPassword"] = MENSAGENS["confirmPassword"]
    if not pin_valido(corpo.get("pin")):
        erros["pin"] = MENSAGENS["pin"]
    if texto(corpo.get("pin")) != texto(corpo.get("confirmPin")):
        erros["confirmPin"] = MENSAGENS["confirmPin"]
    if corpo.get("termsAccepted") is not True:
        erros["terms"] = MENSAGENS["terms"]
    return erros


def validar_login(corpo: dict) -> dict:
    erros = {}
    if not texto(corpo.get("identifier")).strip():
        erros["identifier"] = "Informe seu e-mail, CPF ou CNPJ."
    if not texto(corpo.get("password")):
        erros["password"] = "Informe sua senha."
    elif len(texto(corpo.get("password"))) > 128:
        erros["password"] = "Senha inválida."
    return erros
