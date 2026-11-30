"""Reconhecimento facial: acha o rosto, confere a qualidade, prova de vida e compara.

Como funciona, em linguagem de gente:
  1. Cada foto é aberta só na memória (nunca é gravada em disco) e reduzida para no máximo 640 px.
  2. O detector (YuNet) acha o rosto e 5 pontos: olhos, nariz e cantos da boca.
     Precisa de UM rosto só, grande o bastante, com luz boa e sem tremer.
  3. Para saber se o rosto está de frente ou virado, comparamos a posição do nariz com o meio dos olhos.
  4. PROVA DE VIDA: o app pede para a pessoa olhar de frente e virar o rosto. Uma foto impressa ou a tela
     de outro celular parada não consegue "virar". Também conferimos que as fotos são da MESMA pessoa
     e que não são a mesma imagem repetida.
  5. O reconhecedor (SFace) transforma o rosto alinhado em 128 números (a "assinatura" do rosto).
     Duas assinaturas parecidas (cosseno alto) = mesma pessoa.
A assinatura nunca sai daqui aberta: ela é cifrada pelo serviço de criptografia (servicos.py).

Limites honestos: é uma prova de vida simples (movimento da cabeça). Ela barra foto e tela parada,
mas não um vídeo bem feito ou uma máscara 3D. Para produção, um serviço de liveness certificado.
"""

import base64
import hashlib
import threading

import cv2
import numpy as np

from app import config

TAMANHO_MAXIMO = 640
ROSTO_MINIMO = 90  # px de largura do rosto, depois de reduzir a foto
CONFIANCA_MINIMA = 0.85
NITIDEZ_MINIMA = 25.0  # variância do Laplaciano: abaixo disso a foto está tremida
BRILHO_MINIMO = 45
BRILHO_MAXIMO = 225
FRENTE_MAXIMO = 0.12  # |giro| até isso = de frente
VIRADO_MINIMO = 0.18  # |giro| a partir disso = virou o rosto
MESMA_PESSOA_NAS_POSES = 0.25  # rosto virado muda a assinatura; o limite aqui é mais baixo


class FotoRuim(Exception):
    """Problema na foto, com mensagem para mostrar à pessoa."""


_trava = threading.Lock()  # os modelos do OpenCV não podem ser usados por duas threads ao mesmo tempo
_detector = None
_reconhecedor = None


def _sha256(caminho) -> str:
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for bloco in iter(lambda: f.read(1 << 20), b""):
            h.update(bloco)
    return h.hexdigest()


def carregar_modelos() -> None:
    """Confere a impressão digital dos modelos e carrega. Modelo trocado = serviço não sobe."""
    global _detector, _reconhecedor
    for caminho, esperado in (
        (config.MODELO_DETECTOR, config.MODELO_DETECTOR_SHA256),
        (config.MODELO_RECONHECEDOR, config.MODELO_RECONHECEDOR_SHA256),
    ):
        if not caminho.is_file():
            raise RuntimeError(f"modelo não encontrado: {caminho.name}")
        if _sha256(caminho) != esperado:
            raise RuntimeError(f"modelo alterado (impressão digital não confere): {caminho.name}")
    _detector = cv2.FaceDetectorYN.create(str(config.MODELO_DETECTOR), "", (320, 320), CONFIANCA_MINIMA, 0.3, 5)
    _reconhecedor = cv2.FaceRecognizerSF.create(str(config.MODELO_RECONHECEDOR), "")


def abrir_foto(texto_base64: str, numero: int) -> np.ndarray:
    """Base64 -> imagem (só JPEG ou PNG). Nada é gravado em disco."""
    try:
        if "," in texto_base64[:64]:  # aceita "data:image/jpeg;base64,..."
            texto_base64 = texto_base64.split(",", 1)[1]
        bruto = base64.b64decode(texto_base64, validate=True)
    except Exception as erro:
        raise FotoRuim(f"Foto {numero} inválida.") from erro
    if len(bruto) > config.MAX_FOTO_BYTES:
        raise FotoRuim(f"Foto {numero} grande demais.")
    if not (bruto[:3] == b"\xff\xd8\xff" or bruto[:8] == b"\x89PNG\r\n\x1a\n"):
        raise FotoRuim(f"Foto {numero}: use JPEG ou PNG.")
    imagem = cv2.imdecode(np.frombuffer(bruto, dtype=np.uint8), cv2.IMREAD_COLOR)
    if imagem is None:
        raise FotoRuim(f"Não deu para abrir a foto {numero}.")
    altura, largura = imagem.shape[:2]
    escala = TAMANHO_MAXIMO / max(altura, largura)
    if escala < 1:
        imagem = cv2.resize(imagem, (int(largura * escala), int(altura * escala)), interpolation=cv2.INTER_AREA)
    return imagem


def giro(rosto: np.ndarray) -> float:
    """Quanto o rosto está virado: posição do nariz em relação ao meio dos olhos, dividida pela
    distância entre os olhos. ~0 = de frente; positivo/negativo = virado para um lado ou para o outro."""
    olho_dir = rosto[4:6]
    olho_esq = rosto[6:8]
    nariz = rosto[8:10]
    meio = (olho_dir + olho_esq) / 2
    distancia = float(np.linalg.norm(olho_esq - olho_dir)) or 1.0
    return float((nariz[0] - meio[0]) / distancia)


def _analisar(imagem: np.ndarray, numero: int) -> dict:
    """Acha UM rosto e confere a qualidade. Devolve o rosto, o giro e a assinatura."""
    altura, largura = imagem.shape[:2]
    cinza = cv2.cvtColor(imagem, cv2.COLOR_BGR2GRAY)
    brilho = float(cinza.mean())
    if brilho < BRILHO_MINIMO:
        raise FotoRuim(f"Foto {numero} muito escura. Procure um lugar com mais luz.")
    if brilho > BRILHO_MAXIMO:
        raise FotoRuim(f"Foto {numero} com luz demais. Saia de frente da luz forte.")

    with _trava:
        _detector.setInputSize((largura, altura))
        _, rostos = _detector.detect(imagem)
        if rostos is None or len(rostos) == 0:
            raise FotoRuim(f"Não encontramos um rosto na foto {numero}. Centralize o rosto na moldura.")
        if len(rostos) > 1:
            raise FotoRuim(f"Apareceu mais de um rosto na foto {numero}. Fique sozinho na câmera.")
        rosto = rostos[0]
        if rosto[2] < ROSTO_MINIMO:
            raise FotoRuim(f"Rosto pequeno na foto {numero}. Aproxime o celular.")
        x, y, w, h = (int(max(0, v)) for v in rosto[:4])
        recorte = cinza[y:y + h, x:x + w]
        if recorte.size == 0 or cv2.Laplacian(recorte, cv2.CV_64F).var() < NITIDEZ_MINIMA:
            raise FotoRuim(f"Foto {numero} tremida. Segure o celular parado.")
        alinhado = _reconhecedor.alignCrop(imagem, rosto)
        assinatura = _reconhecedor.feature(alinhado).flatten().astype(np.float32)

    norma = float(np.linalg.norm(assinatura)) or 1.0
    return {"giro": giro(rosto), "assinatura": assinatura / norma, "confianca": float(rosto[14])}


def semelhanca(a: np.ndarray, b: np.ndarray) -> float:
    """Cosseno entre duas assinaturas já normalizadas (1 = idênticas)."""
    return float(np.dot(a, b))


def _sem_repeticao(fotos_base64: list[str]) -> None:
    """A mesma imagem mandada duas vezes não é prova de vida."""
    resumos = {hashlib.sha256(f.encode()).hexdigest() for f in fotos_base64}
    if len(resumos) != len(fotos_base64):
        raise FotoRuim("As fotos estão repetidas. Siga os passos na câmera.")


def cadastrar(fotos_base64: list[str]) -> dict:
    """3 fotos: de frente, virado para um lado, virado para o outro.
    Devolve a assinatura (da foto de frente) e a qualidade. Quem chama cifra antes de guardar."""
    if len(fotos_base64) != 3:
        raise FotoRuim("Envie 3 fotos: de frente, virando para um lado e para o outro.")
    _sem_repeticao(fotos_base64)
    fotos = [_analisar(abrir_foto(f, i + 1), i + 1) for i, f in enumerate(fotos_base64)]
    frente, lado_a, lado_b = fotos
    if abs(frente["giro"]) > FRENTE_MAXIMO:
        raise FotoRuim("Na primeira foto, olhe reto para a câmera.")
    if abs(lado_a["giro"]) < VIRADO_MINIMO or abs(lado_b["giro"]) < VIRADO_MINIMO:
        raise FotoRuim("Vire um pouco mais o rosto quando a câmera pedir.")
    if np.sign(lado_a["giro"]) == np.sign(lado_b["giro"]):
        raise FotoRuim("Vire o rosto uma vez para cada lado.")
    for lado in (lado_a, lado_b):
        if semelhanca(frente["assinatura"], lado["assinatura"]) < MESMA_PESSOA_NAS_POSES:
            raise FotoRuim("As fotos parecem ser de pessoas diferentes. Tente de novo.")
    return {"assinatura": frente["assinatura"], "qualidade": round(frente["confianca"], 3)}


def verificar(fotos_base64: list[str], assinatura_guardada: np.ndarray) -> dict:
    """2 fotos: de frente e virando o rosto (prova de vida). Compara a de frente com a guardada."""
    if len(fotos_base64) != 2:
        raise FotoRuim("Envie 2 fotos: de frente e virando o rosto.")
    _sem_repeticao(fotos_base64)
    frente, virado = (_analisar(abrir_foto(f, i + 1), i + 1) for i, f in enumerate(fotos_base64))
    if abs(frente["giro"]) > FRENTE_MAXIMO:
        raise FotoRuim("Na primeira foto, olhe reto para a câmera.")
    if abs(virado["giro"]) < VIRADO_MINIMO:
        raise FotoRuim("Vire um pouco mais o rosto quando a câmera pedir.")
    if semelhanca(frente["assinatura"], virado["assinatura"]) < MESMA_PESSOA_NAS_POSES:
        raise FotoRuim("As fotos parecem ser de pessoas diferentes. Tente de novo.")
    nota = semelhanca(frente["assinatura"], assinatura_guardada)
    return {"confere": nota >= config.LIMIAR_MESMA_PESSOA, "semelhanca": round(nota, 3)}


def para_texto(assinatura: np.ndarray) -> str:
    """Assinatura -> texto (base64 dos 128 números) para cifrar."""
    return base64.b64encode(assinatura.astype(np.float32).tobytes()).decode()


def de_texto(texto: str) -> np.ndarray:
    dados = np.frombuffer(base64.b64decode(texto), dtype=np.float32)
    if dados.shape != (128,):
        raise ValueError("assinatura inválida")
    return dados
