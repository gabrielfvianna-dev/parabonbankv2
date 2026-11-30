"""Cria dois usuários de teste para usar no app: um de conta pessoal (CPF) e um de conta empresarial (CNPJ).

Uso (com o projeto rodando: npm start ou F5), na pasta do projeto:
  backend\\autenticacao\\.venv\\Scripts\\python database\\criar_usuarios_teste.py

Cada usuário recebe:
  - cadastro completo (CPF ou CNPJ válidos, gerados aqui), senha forte e PIN;
  - R$ 1.000,00 pelo depósito de teste (precisa de PERMITIR_DEPOSITO_TESTE=true em backend/.env);
  - chaves Pix: documento (CPF ou CNPJ) e e-mail.

Os dados de acesso ficam em database/usuarios_teste.txt (fora do git). Rodar de novo cria
outros dois usuários e substitui o arquivo.
"""

import random
import secrets
import string
import sys
from datetime import datetime
from pathlib import Path

import httpx

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3000"
ARQUIVO = Path(__file__).resolve().parent / "usuarios_teste.txt"


def gerar_cpf() -> str:
    numeros = [random.randint(0, 9) for _ in range(9)]
    for _ in range(2):
        soma = sum(v * p for v, p in zip(numeros, range(len(numeros) + 1, 1, -1)))
        numeros.append(0 if soma % 11 < 2 else 11 - soma % 11)
    return "".join(map(str, numeros))


def gerar_cnpj() -> str:
    """CNPJ alfanumérico (formato da Receita desde julho de 2026) com os dígitos verificadores certos."""
    base = "".join(random.choice(string.digits + string.ascii_uppercase) for _ in range(12))
    valores = [ord(c) - 48 for c in base]
    for pesos in ((5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2), (6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)):
        resto = sum(v * p for v, p in zip(valores, pesos)) % 11
        valores.append(0 if resto < 2 else 11 - resto)
    return base + "".join(str(v) for v in valores[12:])


def gerar_senha() -> str:
    # Atende a regra do app: maiúscula, minúscula, número e caractere especial.
    return f"Parabon@{secrets.randbelow(9000) + 1000}x"


def gerar_pin() -> str:
    while True:
        pin = f"{secrets.randbelow(1_000_000):06d}"
        if len(set(pin)) > 1 and pin not in ("123456", "654321"):
            return pin


def celular() -> str:
    return "119" + "".join(random.choice("0123456789") for _ in range(8))


def mascara_cpf(c: str) -> str:
    return f"{c[:3]}.{c[3:6]}.{c[6:9]}-{c[9:]}"


def mascara_cnpj(c: str) -> str:
    return f"{c[:2]}.{c[2:5]}.{c[5:8]}/{c[8:12]}-{c[12:]}"


def exigir(resposta: httpx.Response, etapa: str) -> dict:
    if resposta.status_code not in (200, 201):
        raise SystemExit(f"Falhou em '{etapa}': {resposta.status_code} {resposta.text[:200]}")
    return resposta.json()


def criar(cliente: httpx.Client, dados: dict, chaves: list[str]) -> dict:
    exigir(cliente.post("/api/auth/cadastro", json=dados), "cadastro")
    login = exigir(cliente.post("/api/auth/login", json={"identifier": dados["email"], "password": dados["password"]}), "login")
    cabecalho = {"Authorization": f"Bearer {login['token']}"}
    exigir(cliente.post("/api/dev/depositar", json={"amount": 1000}, headers=cabecalho), "depósito de teste")
    for tipo in chaves:
        exigir(cliente.post("/api/pix/chaves", json={"keyType": tipo}, headers=cabecalho), f"chave Pix {tipo}")
    conta = exigir(cliente.get("/api/clientes/me", headers=cabecalho), "dados da conta")["contas"][0]
    return conta


def main() -> None:
    cliente = httpx.Client(base_url=BASE, timeout=60)
    try:
        cliente.get("/api/health").raise_for_status()
    except httpx.HTTPError:
        raise SystemExit("O projeto não está rodando. Rode npm start (ou F5) e tente de novo.")

    sufixo = secrets.token_hex(3)

    senha_pf, pin_pf, cpf = gerar_senha(), gerar_pin(), gerar_cpf()
    pessoa = {
        "personType": "PF", "fullName": "Ana Teste Pessoal", "cpf": cpf, "birthDate": "15-03-1995",
        "email": f"ana.pessoal.{sufixo}@teste.parabon", "phone": celular(),
        "password": senha_pf, "confirmPassword": senha_pf, "pin": pin_pf, "confirmPin": pin_pf,
        "termsAccepted": True,
    }

    senha_pj, pin_pj, cnpj = gerar_senha(), gerar_pin(), gerar_cnpj()
    empresa = {
        "personType": "PJ", "fullName": "Padaria Teste Empresarial LTDA", "tradeName": "Padaria Teste",
        "cnpj": cnpj, "birthDate": "01-02-2010",
        "email": f"padaria.empresa.{sufixo}@teste.parabon", "phone": celular(),
        "password": senha_pj, "confirmPassword": senha_pj, "pin": pin_pj, "confirmPin": pin_pj,
        "termsAccepted": True,
    }

    conta_pf = criar(cliente, pessoa, ["CPF", "EMAIL"])
    conta_pj = criar(cliente, empresa, ["CPF", "EMAIL"])  # "CPF" na empresa vira chave CNPJ

    def bloco(titulo, dados, documento_rotulo, documento, conta, chave_doc):
        return "\n".join([
            titulo,
            "-" * len(titulo),
            f"Nome:            {dados['fullName']}",
            f"{documento_rotulo:<17}{documento}",
            f"E-mail:          {dados['email']}",
            f"Telefone:        {dados['phone']}",
            f"Senha:           {dados['password']}",
            f"PIN:             {dados['pin']}",
            f"Data:            {dados['birthDate']}",
            f"Conta:           {conta['accountType']} {conta['agency']} / {conta['accountNumber']}-{conta['accountDigit']}",
            f"Saldo inicial:   R$ {conta['balance']:.2f}",
            f"Chaves Pix:      {chave_doc} e {dados['email']}",
            "",
        ])

    texto = "\n".join([
        "PARABON BANK - USUÁRIOS DE TESTE (só para desenvolvimento; não versionar)",
        f"Criados em {datetime.now():%d/%m/%Y %H:%M}. Entre no app com o e-mail, o documento ou a senha abaixo.",
        "Teste de Pix: na conta pessoal, envie para a chave CNPJ ou o e-mail da empresa (e vice-versa).",
        "",
        bloco("CONTA PESSOAL (CPF)", pessoa, "CPF:", mascara_cpf(cpf), conta_pf, mascara_cpf(cpf)),
        bloco("CONTA EMPRESARIAL (CNPJ)", empresa, "CNPJ:", mascara_cnpj(cnpj), conta_pj, mascara_cnpj(cnpj))
        + "Razão social:    " + empresa["fullName"] + "\nNome fantasia:   " + empresa["tradeName"] + "\n",
    ])
    ARQUIVO.write_text(texto, encoding="utf-8")
    print(f"Usuários criados. Dados de acesso em {ARQUIVO}")


if __name__ == "__main__":
    main()
