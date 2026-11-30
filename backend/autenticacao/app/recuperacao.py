"""Recuperação de senha ("Esqueci minha senha").

Duas etapas, as duas exigidas:
  1. A pessoa confirma CPF (ou CNPJ, na conta empresarial), data de nascimento (ou de abertura
     da empresa), e-mail e telefone do cadastro.
     Se tudo bater, um código de 6 dígitos vai para o e-mail cadastrado.
  2. Com o código, ela cria a senha nova. Todas as sessões abertas caem.

Segurança:
  - A resposta da etapa 1 é sempre a mesma: não revela se o CPF existe nem qual dado estava errado.
  - O código é sorteado e conferido pelo serviço de criptografia. Aqui fica só a assinatura
    dele (HMAC amarrado ao CPF), na memória: nunca o número em si.
    Vale RECUPERACAO_MINUTOS e aceita RECUPERACAO_MAX_TENTATIVAS erros.
  - Um código novo só pode ser pedido depois de RECUPERACAO_INTERVALO_SEGUNDOS.
  - O gateway limita as duas rotas por IP, como o login.
  - Tudo vai para a auditoria.
Se o serviço reiniciar, os códigos pendentes deixam de valer (basta pedir outro).
"""

import hmac
import logging
import threading
import time

from app import config, correio, cripto, repositorio as repo
from app.banco import transacao
from app.erros import ErroApi
from app.validacoes import (
    email_valido, nascimento_para_sql, normalizar_cnpj, senha_valida, somente_numeros, telefone_valido, texto,
    tipo_de_documento,
)

RESPOSTA_PEDIDO = {
    "message": "Se os dados estiverem corretos, enviamos um código de 6 dígitos para o e-mail cadastrado. "
               "Ele vale por %d minutos." % config.RECUPERACAO_MINUTOS
}
CODIGO_INVALIDO = (400, "Código inválido ou expirado. Confira o e-mail ou peça um novo código.")

log = logging.getLogger("autenticacao")

_pendentes: dict[str, dict] = {}  # índice do CPF -> pedido em aberto
_trava = threading.Lock()


def _limpar_vencidos(agora: float) -> None:
    for chave in [c for c, p in _pendentes.items() if p["expira"] <= agora]:
        del _pendentes[chave]


def _erro_de_validacao(erros: dict) -> ErroApi:
    detalhes = "\n".join(f"• {mensagem}" for mensagem in erros.values())
    return ErroApi(400, f"Corrija os dados abaixo:\n{detalhes}", erros)


def _documento(corpo: dict) -> tuple[str, str] | None:
    """CPF (conta pessoal) ou CNPJ (conta empresarial), no campo "document" (ou "cpf", do app antigo).

    Devolve ("cpf" | "cnpj", valor normalizado) ou None se não for nenhum dos dois.
    """
    bruto = texto(corpo.get("document") or corpo.get("cpf")).strip()
    tipo = tipo_de_documento(bruto)
    if tipo == "cpf":
        return "cpf", somente_numeros(bruto)
    if tipo == "cnpj":
        return "cnpj", normalizar_cnpj(bruto)
    return None


# ------------------------------------------------------------------ etapa 1


def pedir_codigo(corpo: dict, ip: str | None) -> dict:
    erros = {}
    documento = _documento(corpo)
    if not documento:
        erros["document"] = "Informe um CPF ou CNPJ válido."
    if not nascimento_para_sql(corpo.get("birthDate")):
        erros["birthDate"] = "Informe uma data válida (DD-MM-AAAA)."
    if not email_valido(texto(corpo.get("email")).strip()):
        erros["email"] = "Informe um e-mail válido."
    if not telefone_valido(corpo.get("phone")):
        erros["phone"] = "Informe um telefone válido."
    if erros:
        raise _erro_de_validacao(erros)

    tipo, valor = documento
    indice_cpf = cripto.indice(tipo, valor)  # índice do CPF ou do CNPJ (contexto do código)
    with transacao() as cur:
        usuario = repo.buscar_para_login(cur, tipo, indice_cpf)

    if not usuario or not _dados_conferem(usuario, corpo):
        _auditar("RECUPERACAO_SENHA_PEDIDO", "FALHA", usuario, ip)
        return RESPOSTA_PEDIDO  # mesma resposta: não revela o que estava errado

    if usuario["status"] != "ATIVO" or usuario["usuario_status"] != "ATIVO":
        _auditar("RECUPERACAO_SENHA_PEDIDO", "FALHA", usuario, ip)
        return RESPOSTA_PEDIDO

    agora = time.monotonic()
    with _trava:
        _limpar_vencidos(agora)
        anterior = _pendentes.get(indice_cpf)
        if anterior and agora - anterior["criado"] < config.RECUPERACAO_INTERVALO_SEGUNDOS:
            return RESPOSTA_PEDIDO  # já mandamos um código há pouco: não reenvia
        codigo, assinatura = cripto.gerar_codigo(indice_cpf)
        _pendentes[indice_cpf] = {
            "assinatura": assinatura,
            "criado": agora,
            "expira": agora + config.RECUPERACAO_MINUTOS * 60,
            "tentativas": 0,
            "cliente_id": usuario["id"],
            "usuario_id": usuario["usuario_id"],
        }

    email = texto(corpo["email"]).strip().lower()
    try:
        correio.enviar(
            email,
            "Seu código para redefinir a senha",
            "Redefinição de senha",
            [
                "Recebemos um pedido para redefinir a senha da sua conta.",
                f"Digite o código abaixo no app. Ele vale por {config.RECUPERACAO_MINUTOS} minutos "
                "e só pode ser usado uma vez.",
            ],
            codigo=codigo,
            rodape="Se você não pediu, ignore este e-mail: sua senha continua a mesma. "
                   "O Parabon Bank nunca pede este código por telefone, mensagem ou e-mail.",
            aviso_dev=f"código de recuperação do cliente {usuario['id']}: {codigo}",
        )
    except Exception as erro:
        # Sem o e-mail o código não serve: descarta e avisa a pessoa para tentar de novo.
        with _trava:
            _pendentes.pop(indice_cpf, None)
        log.error("erro ao enviar e-mail de recuperação: %s", type(erro).__name__)
        _auditar("RECUPERACAO_SENHA_EMAIL", "FALHA", usuario, ip)
        raise ErroApi(503, "Não conseguimos enviar o e-mail agora. Tente novamente em alguns minutos.") from erro
    _auditar("RECUPERACAO_SENHA_PEDIDO", "SUCESSO", usuario, ip)
    return RESPOSTA_PEDIDO


def _dados_conferem(usuario: dict, corpo: dict) -> bool:
    """Compara data de nascimento, e-mail e telefone informados com os do cadastro (decifrados)."""
    valores = cripto.abrir({"email": usuario["email_cifrado"], "telefone": usuario["telefone_cifrado"]})
    nascimento = usuario["data_nascimento"].isoformat() if usuario["data_nascimento"] else ""
    confere = [
        hmac.compare_digest(nascimento, nascimento_para_sql(corpo["birthDate"]) or ""),
        hmac.compare_digest((valores.get("email") or "").lower(), texto(corpo["email"]).strip().lower()),
        hmac.compare_digest(somente_numeros(valores.get("telefone") or ""), somente_numeros(corpo["phone"])),
    ]
    return all(confere)


# ------------------------------------------------------------------ etapa 2


def redefinir(corpo: dict, ip: str | None) -> dict:
    erros = {}
    documento = _documento(corpo)
    if not documento:
        erros["document"] = "Informe um CPF ou CNPJ válido."
    codigo = somente_numeros(corpo.get("code"))
    if len(codigo) != 6:
        erros["code"] = "Informe o código de 6 dígitos enviado por e-mail."
    if not senha_valida(corpo.get("password")):
        erros["password"] = "A senha deve ter 8–64 caracteres, com maiúscula, minúscula, número e caractere especial."
    if texto(corpo.get("password")) != texto(corpo.get("confirmPassword")):
        erros["confirmPassword"] = "As senhas não são iguais."
    if erros:
        raise _erro_de_validacao(erros)

    indice_cpf = cripto.indice(*documento)  # índice do CPF ou do CNPJ
    with _trava:
        _limpar_vencidos(time.monotonic())
        pedido = _pendentes.get(indice_cpf)
        if not pedido:
            raise ErroApi(*CODIGO_INVALIDO)
        # Conferido pela criptografia, ainda dentro da trava: dois envios ao mesmo tempo
        # não conseguem usar o mesmo código duas vezes.
        if not cripto.conferir_codigo(indice_cpf, codigo, pedido["assinatura"]):
            pedido["tentativas"] += 1
            if pedido["tentativas"] >= config.RECUPERACAO_MAX_TENTATIVAS:
                del _pendentes[indice_cpf]
                falha = (400, "Muitas tentativas com código errado. Peça um novo código.")
            else:
                falha = CODIGO_INVALIDO
            pedido_falho = pedido
        else:
            del _pendentes[indice_cpf]  # código só serve uma vez
            pedido_falho = None

    if pedido_falho:
        _auditar("RECUPERACAO_SENHA_CODIGO", "FALHA",
                 {"id": pedido_falho["cliente_id"], "usuario_id": pedido_falho["usuario_id"]}, ip)
        raise ErroApi(*falha)

    senha_hash = cripto.gerar_hash_senha(corpo["password"])
    with transacao() as cur:
        repo.atualizar_senha_hash(cur, pedido["usuario_id"], senha_hash)
        repo.limpar_tentativas(cur, pedido["usuario_id"])  # desbloqueia, se estava bloqueado
        repo.encerrar_sessoes_do_cliente(cur, pedido["cliente_id"])
        repo.registrar_auditoria(
            cur, acao="RECUPERACAO_SENHA_REDEFINIDA", entidade="usuario_acesso",
            entidade_id=pedido["usuario_id"], resultado="SUCESSO",
            cliente_id=pedido["cliente_id"], usuario_id=pedido["usuario_id"], ip=ip,
        )
        cliente = repo.buscar_cliente(cur, pedido["cliente_id"])

    # Aviso de segurança: se não foi a própria pessoa, ela fica sabendo.
    try:
        email = cripto.abrir({"email": cliente["email_cifrado"]})["email"]
        correio.enviar(
            email,
            "Sua senha foi alterada",
            "Sua senha foi alterada",
            [
                "A senha da sua conta Parabon Bank acabou de ser alterada pelo app.",
                "Por segurança, encerramos todas as sessões abertas. Entre de novo com a senha nova.",
            ],
            rodape="Se não foi você, entre em contato com o Parabon Bank imediatamente.",
            aviso_dev=f"aviso de senha alterada enviado ao cliente {pedido['cliente_id']}",
        )
    except Exception:  # o aviso não pode desfazer a troca já feita
        pass

    return {"message": "Senha alterada com sucesso. Entre com a nova senha."}


def _auditar(acao: str, resultado: str, usuario: dict | None, ip: str | None) -> None:
    with transacao() as cur:
        repo.registrar_auditoria(
            cur, acao=acao, entidade="usuario_acesso", resultado=resultado,
            entidade_id=usuario["usuario_id"] if usuario else None,
            cliente_id=usuario["id"] if usuario else None,
            usuario_id=usuario["usuario_id"] if usuario else None, ip=ip,
        )
