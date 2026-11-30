"""Envia um e-mail de teste no visual do Parabon Bank, usando a configuração do .env.

Uso (na pasta backend/autenticacao, com o serviço de criptografia ligado):
  .venv\\Scripts\\python -m app.testar_email destino@exemplo.com
"""

import sys

from app import correio


def main() -> int:
    if len(sys.argv) != 2 or "@" not in sys.argv[1]:
        print("Uso: python -m app.testar_email destino@exemplo.com")
        return 2
    if not correio.configurado():
        print("SMTP não configurado no .env. Rode o configurar_email.ps1 primeiro.")
        return 1
    try:
        correio.enviar(
            sys.argv[1],
            "Teste de e-mail do Parabon Bank",
            "Tudo certo com o seu e-mail",
            [
                "Este é um teste do envio de e-mails do Parabon Bank.",
                "Se você está lendo isto, o Esqueci minha senha já consegue mandar os códigos.",
            ],
            codigo="123456",
            rodape="Este código é só um exemplo e não vale para nada.",
            aviso_dev="",
        )
    except Exception as erro:  # mostra o motivo sem expor a senha
        print(f"Falhou: {type(erro).__name__}: {erro}")
        return 1
    print("E-mail de teste enviado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
