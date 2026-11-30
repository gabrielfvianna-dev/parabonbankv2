"""Gateway do Parabon Bank: única porta pública do backend.

O app (frontend/services/api.js) chama http(s)://<host>:3000/api/...
  /api/health      -> responde aqui
  /api/auth/*      -> serviço de autenticação (Python)
  /api/*  (demais) -> valida a sessão na autenticação e repassa aos módulos (contas, clientes, Pix)

Execução: python -m app.main
"""

import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import config
from app.limites import Limitador

log = logging.getLogger("gateway")

# Cabeçalhos do app que podem seguir adiante. Todo o resto é descartado,
# inclusive X-Cliente-Id e chaves internas forjadas pelo cliente.
CABECALHOS_PERMITIDOS = {"content-type", "accept", "accept-language", "idempotency-key"}

ROTAS_AUTH_LIMITADAS = {
    "/api/auth/login", "/api/auth/cadastro", "/api/auth/token",
    "/api/auth/senha/esqueci", "/api/auth/senha/redefinir",
    # Configurações: segundo passo do login, 2FA, trocar senha e contato (todas confirmam senha ou código).
    "/api/auth/login/2fa", "/api/auth/2fa/iniciar", "/api/auth/2fa/confirmar", "/api/auth/2fa/desativar",
    "/api/auth/2fa/codigos", "/api/auth/senha/trocar", "/api/auth/contato",
}
ROTAS_REFRESH_LIMITADAS = {"/api/auth/refresh"}

# RFC 6750: avisa o app que o access token deve ser renovado. Só é enviado
# quando a requisição foi barrada aqui, antes de chegar ao módulo.
TOKEN_INVALIDO = {"WWW-Authenticate": 'Bearer error="invalid_token"'}
# Consultar chave também é limitado: impede varrer chaves para descobrir nomes de clientes.
ROTAS_PIX_LIMITADAS = {
    "/api/pix/enviar", "/api/pix/consultar-chave",
    "/api/boletos", "/api/boletos/consultar", "/api/credito/contratar", "/api/credito/simular",
    "/api/cartoes", "/api/seguros/simular", "/api/seguros/contratar",
    "/api/extrato/documento", "/api/lembretes", "/api/contestacoes", "/api/contestacoes/contexto",
    "/api/biometria/cadastrar", "/api/biometria/verificar", "/api/biometria/apagar",
    "/api/empresas/convidar", "/api/empresas/vinculos", "/api/biometria/lojas", "/api/maquininha",
}
# Rotas que recebem fotos do rosto (limite de tamanho maior).
ROTAS_BIOMETRIA = {"/api/biometria/cadastrar", "/api/biometria/verificar"}


def _recebe_fotos(caminho: str) -> bool:
    """Rotas que recebem fotos do rosto: biometria e o Face Pay da maquininha (/api/maquininha/<id>/rosto)."""
    if caminho in ROTAS_BIOMETRIA:
        return True
    partes = caminho.split("/")
    return len(partes) == 5 and caminho.startswith("/api/maquininha/") and partes[3].isdigit() and partes[4] == "rosto"


def _mexe_com_dinheiro(caminho: str) -> bool:
    """Rotas que movem dinheiro ou confirmam senha: mesmo limite por IP do Pix.

    Inclui todo ".../pagar", ".../quitar" e ".../desistir" (alguns têm um id no meio do caminho).
    Nos cartões, ver os dados completos, ativar e cancelar também pedem senha: entram no mesmo limite.
    """
    if caminho.startswith("/api/cartoes/") and caminho.endswith(("/dados", "/cancelar", "/ativar")):
        return True
    # Maquininha: pagar (cartão, Pix, rosto) mexe em dinheiro; o rosto também não pode ser tentado sem parar.
    if caminho.startswith("/api/maquininha/") and caminho.endswith(("/cartao", "/pix", "/rosto")):
        return True
    # Acesso do dono à empresa: aceitar, recusar e encerrar pedem senha.
    if caminho.startswith("/api/empresas/vinculos/") and caminho.endswith(("/aceitar", "/recusar", "/encerrar")):
        return True
    # Seguros: cancelar pede senha e acionar (sinistro) não pode virar enxurrada de pedidos.
    if caminho.startswith("/api/seguros/") and caminho.endswith(("/cancelar", "/sinistro")):
        return True
    return caminho in ROTAS_PIX_LIMITADAS or caminho.endswith(("/pagar", "/quitar", "/desistir"))

_limitador = Limitador()
_clientes: dict[str, httpx.AsyncClient] = {}


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    config.validar()
    _clientes["auth"] = httpx.AsyncClient(base_url=config.AUTH_URL, timeout=config.TIMEOUT_SEGUNDOS)
    _clientes["api"] = httpx.AsyncClient(base_url=config.API_URL, timeout=config.TIMEOUT_SEGUNDOS)
    yield
    for cliente in _clientes.values():
        await cliente.aclose()


app = FastAPI(
    title="Parabon Bank - Gateway",
    lifespan=ciclo_de_vida,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGENS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Authorization", "Idempotency-Key"],
    expose_headers=["WWW-Authenticate"],
)


def _json(status: int, mensagem: str, **cabecalhos) -> JSONResponse:
    return JSONResponse(status_code=status, content={"message": mensagem}, headers=cabecalhos)


def _ip(request: Request) -> str:
    if config.CONFIAR_PROXY:
        encaminhado = request.headers.get("x-forwarded-for", "")
        if encaminhado:
            return encaminhado.split(",")[0].strip()[:45]
    return request.client.host if request.client else "desconhecido"


def _caminho_seguro(caminho: str) -> bool:
    """Bloqueia Path Traversal e caminhos fora de /api/."""
    if not caminho.startswith("/api/") or "\\" in caminho or "//" in caminho:
        return False
    return all(parte not in (".", "..") for parte in caminho.split("/"))


def _cabecalhos_seguranca(resposta: Response) -> Response:
    resposta.headers["X-Content-Type-Options"] = "nosniff"
    resposta.headers["X-Frame-Options"] = "DENY"
    resposta.headers["Referrer-Policy"] = "no-referrer"
    resposta.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    resposta.headers["Cache-Control"] = "no-store"
    if config.TLS_CERT:
        resposta.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return resposta


@app.middleware("http")
async def seguranca(request: Request, chamar_proximo):
    return _cabecalhos_seguranca(await chamar_proximo(request))


async def _repassar(destino: str, request: Request, corpo: bytes, extras: dict) -> Response:
    cabecalhos = {nome: valor for nome, valor in request.headers.items() if nome.lower() in CABECALHOS_PERMITIDOS}
    cabecalhos.update(extras)
    try:
        resposta = await _clientes[destino].request(
            request.method,
            request.url.path,
            params=request.url.query or None,
            content=corpo,
            headers=cabecalhos,
        )
    except httpx.HTTPError:
        return _json(502, "Serviço temporariamente indisponível.")
    return Response(
        content=resposta.content,
        status_code=resposta.status_code,
        media_type=resposta.headers.get("content-type", "application/json"),
    )


async def _validar_sessao(request: Request) -> dict | Response:
    tipo, _, token = request.headers.get("authorization", "").partition(" ")
    token = token.strip()
    if tipo != "Bearer" or not token:
        return _json(401, "Faça login para continuar.")
    if len(token) > 2048:
        return _json(401, "Sessão inválida. Faça login novamente.", **TOKEN_INVALIDO)
    try:
        resposta = await _clientes["auth"].post(
            "/interno/sessao/validar",
            json={"token": token},
            headers={"X-Chave-Interna": config.AUTH_CHAVE},
        )
    except httpx.HTTPError:
        return _json(502, "Serviço temporariamente indisponível.")
    if resposta.status_code >= 500:
        return _json(502, "Serviço temporariamente indisponível.")
    if resposta.status_code == 401:
        # Token vencido é normal (a cada 15 min). Token adulterado ou revogado não é.
        if "expirada".encode() not in resposta.content:
            log.warning("suspeito: token inválido ip=%s rota=%s", _ip(request), request.url.path)
        return Response(
            content=resposta.content, status_code=401, media_type="application/json", headers=TOKEN_INVALIDO
        )
    if resposta.status_code == 403:
        log.warning("suspeito: acesso de usuário bloqueado ip=%s rota=%s", _ip(request), request.url.path)
        return Response(content=resposta.content, status_code=403, media_type="application/json")
    if resposta.status_code != 200:
        return _json(401, "Sessão inválida. Faça login novamente.", **TOKEN_INVALIDO)
    return resposta.json()


@app.get("/api/health")
async def health():
    try:
        resposta = await _clientes["auth"].get("/interno/saude")
        if resposta.status_code == 200:
            return {"status": "ok"}
    except httpx.HTTPError:
        pass
    return _json(503, "Serviço temporariamente indisponível.")


@app.api_route("/{caminho:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def roteador(caminho: str, request: Request):
    caminho = request.url.path
    if not _caminho_seguro(caminho):
        return _json(404, "Rota não encontrada.")

    ip = _ip(request)

    # DDoS / Brute Force / Credential Stuffing: limites por IP.
    regras = [("geral", *config.LIMITE_GERAL)]
    if request.method == "POST" and caminho in ROTAS_AUTH_LIMITADAS:
        regras.append(("auth", *config.LIMITE_AUTH))
    if request.method == "POST" and caminho in ROTAS_REFRESH_LIMITADAS:
        regras.append(("refresh", *config.LIMITE_REFRESH))
    if request.method == "POST" and _mexe_com_dinheiro(caminho):
        regras.append(("pix", *config.LIMITE_PIX))
    for grupo, maximo, janela in regras:
        permitido, espera = _limitador.permitir(grupo, ip, maximo, janela)
        if not permitido:
            log.warning("suspeito: limite '%s' excedido ip=%s rota=%s", grupo, ip, caminho)
            return _json(429, "Muitas tentativas. Aguarde alguns minutos.", **{"Retry-After": str(espera)})

    # Fotos do rosto (biometria) podem ter até 4 MB; todo o resto continua com o limite pequeno.
    limite = config.MAX_CORPO_BIOMETRIA if _recebe_fotos(caminho) else config.MAX_CORPO_BYTES
    tamanho = request.headers.get("content-length")
    if tamanho is not None and (not tamanho.isdigit() or int(tamanho) > limite):
        return _json(413, "Requisição muito grande.")
    corpo = await request.body()
    if len(corpo) > limite:
        return _json(413, "Requisição muito grande.")

    # Autenticação: o serviço de autenticação recebe o token (logout) e o IP real.
    if caminho.startswith("/api/auth/"):
        extras = {"X-Chave-Interna": config.AUTH_CHAVE, "X-Forwarded-For": ip}
        if "authorization" in request.headers:
            extras["Authorization"] = request.headers["authorization"]
        return await _repassar("auth", request, corpo, extras)

    # Demais rotas: exigem sessão válida. O token não segue adiante;
    # o módulo recebe só a identidade já conferida.
    sessao = await _validar_sessao(request)
    if isinstance(sessao, Response):
        return sessao
    extras = {
        "X-Chave-Gateway": config.API_CHAVE,
        "X-Cliente-Id": str(sessao["clienteId"]),
        "X-Usuario-Id": str(sessao["usuarioId"]),
        "X-Sessao-Id": str(sessao["sessaoId"]),
        "X-Forwarded-For": ip,
    }
    return await _repassar("api", request, corpo, extras)


if __name__ == "__main__":
    import uvicorn

    config.validar()
    tls = {"ssl_certfile": config.TLS_CERT, "ssl_keyfile": config.TLS_CHAVE} if config.TLS_CERT else {}
    uvicorn.run(app, host=config.HOST, port=config.PORTA, server_header=False, access_log=False, **tls)
