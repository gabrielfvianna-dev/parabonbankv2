"""Envio de e-mails do serviço de autenticação (código de recuperação de senha e aviso de troca).

Configuração no .env (feita pelo script backend/autenticacao/configurar_email.ps1):
  SMTP_HOST, SMTP_PORTA, SMTP_USUARIO, SMTP_REMETENTE
  SMTP_SENHA_CIFRADA  -> a senha do e-mail cifrada pelo serviço de criptografia (AES-256-GCM).
                         Ela só é aberta, pela criptografia, no momento de enviar.
A conexão com o servidor de e-mail é sempre cifrada: porta 465 usa SSL direto, as demais STARTTLS,
e o certificado do servidor é conferido.
Sem SMTP_HOST o e-mail não sai: o aviso vai para o terminal (só para desenvolvimento).

Visual: as mesmas cores do app (frontend/constants/colors.js).
"""

import html
import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from app import config, cripto

log = logging.getLogger("autenticacao")

# Cores oficiais do Parabon Bank (iguais às do app).
VINHO = "#5B0F18"       # burgundy: cor principal
VINHO_VIVO = "#7A1F2B"  # wine
CREME = "#F8F1E7"       # cream: fundo
ROSE = "#D8A7A7"        # roseDust: detalhes
TEXTO = "#1E1E1E"       # espresso
BRANCO = "#FFFFFF"


def configurado() -> bool:
    return bool(config.SMTP_HOST)


def enviar(destino: str, assunto: str, titulo: str, paragrafos: list[str], aviso_dev: str,
           codigo: str | None = None, rodape: str | None = None) -> None:
    """Monta o e-mail (HTML + texto simples) e envia. Sem SMTP, só registra aviso_dev no terminal."""
    if not configurado():
        # "warning" faz o iniciar.js mostrar esta linha no terminal.
        log.warning("warning: SMTP não configurado (desenvolvimento). %s", aviso_dev)
        return

    mensagem = EmailMessage()
    mensagem["From"] = formataddr(("Parabon Bank", config.SMTP_REMETENTE))
    mensagem["To"] = destino
    mensagem["Subject"] = assunto
    mensagem["Message-ID"] = make_msgid(domain=config.SMTP_REMETENTE.split("@")[-1] or None)
    # Texto simples para leitores que não mostram HTML; o HTML é a versão bonita.
    mensagem.set_content(montar_texto(titulo, paragrafos, codigo, rodape))
    mensagem.add_alternative(montar_html(titulo, paragrafos, codigo, rodape), subtype="html")

    senha = _senha_smtp()
    contexto = ssl.create_default_context()  # confere o certificado do servidor de e-mail
    if config.SMTP_PORTA == 465:
        servidor = smtplib.SMTP_SSL(config.SMTP_HOST, config.SMTP_PORTA, context=contexto, timeout=15)
    else:
        servidor = smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORTA, timeout=15)
        servidor.starttls(context=contexto)
    with servidor:
        if config.SMTP_USUARIO:
            servidor.login(config.SMTP_USUARIO, senha)
        servidor.send_message(mensagem)


def _senha_smtp() -> str:
    """A senha do e-mail fica cifrada no .env; quem abre é o serviço de criptografia."""
    if not config.SMTP_SENHA_CIFRADA:
        return ""
    return cripto.abrir({"smtp_senha": config.SMTP_SENHA_CIFRADA})["smtp_senha"]


# ------------------------------------------------------------------ modelo


def montar_texto(titulo: str, paragrafos: list[str], codigo: str | None, rodape: str | None) -> str:
    partes = ["PARABON BANK", "", titulo, ""]
    for paragrafo in paragrafos:
        partes += [paragrafo, ""]
    if codigo:
        partes += [f"Seu código: {codigo}", ""]
    if rodape:
        partes += [rodape, ""]
    partes.append("Este é um e-mail automático do Parabon Bank. Não responda.")
    return "\n".join(partes)


def montar_html(titulo: str, paragrafos: list[str], codigo: str | None, rodape: str | None) -> str:
    """HTML em tabelas e estilos na própria tag: é o que funciona no Gmail, Outlook e celulares."""
    e = html.escape
    texto = "".join(
        f'<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:{TEXTO};">{e(p)}</p>'
        for p in paragrafos
    )
    bloco_codigo = ""
    if codigo:
        # Dígitos separados e grandes, fáceis de ler e copiar no celular.
        bloco_codigo = f"""
        <tr><td align="center" style="padding:8px 32px 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr><td style="background:{CREME};border:2px solid {ROSE};border-radius:12px;padding:18px 28px;">
              <div style="font-family:'Courier New',Courier,monospace;font-size:36px;font-weight:700;
                          letter-spacing:10px;color:{VINHO};text-align:center;">{e(codigo)}</div>
            </td></tr>
          </table>
        </td></tr>"""
    bloco_rodape = ""
    if rodape:
        bloco_rodape = f"""
        <tr><td style="padding:0 32px 32px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td style="border-left:4px solid {VINHO_VIVO};background:{CREME};border-radius:8px;padding:14px 16px;">
              <p style="margin:0;font-size:14px;line-height:21px;color:{VINHO_VIVO};">{e(rodape)}</p>
            </td></tr>
          </table>
        </td></tr>"""

    return f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>{e(titulo)}</title>
</head>
<body style="margin:0;padding:0;background:{CREME};font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{CREME};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
             style="max-width:520px;background:{BRANCO};border-radius:16px;overflow:hidden;border:1px solid {ROSE};">

        <!-- Cabeçalho com a marca, igual ao topo das telas do app -->
        <tr><td align="center" style="background:{VINHO};padding:28px 24px;">
          <div style="font-size:30px;font-weight:700;letter-spacing:3px;color:{CREME};">PARABON</div>
          <div style="font-size:14px;font-weight:500;letter-spacing:5px;color:{ROSE};margin-top:2px;">BANK</div>
        </td></tr>

        <!-- Título e mensagem -->
        <tr><td style="padding:32px 32px 8px;">
          <h1 style="margin:0 0 16px;font-size:24px;line-height:30px;font-weight:700;color:{TEXTO};">{e(titulo)}</h1>
          {texto}
        </td></tr>
        {bloco_codigo}
        {bloco_rodape}

        <!-- Rodapé -->
        <tr><td align="center" style="background:{CREME};padding:18px 24px;border-top:1px solid {ROSE};">
          <p style="margin:0;font-size:12px;line-height:18px;color:#6B6B6B;">
            E-mail automático do Parabon Bank. Não responda esta mensagem.
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>"""
