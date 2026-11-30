"""Testes do reconhecimento facial que não precisam de fotos de pessoas de verdade.

Rodar: .venv\\Scripts\\python -m unittest discover -s testes
"""

import base64
import unittest

import cv2
import numpy as np

from app import rosto


def foto(valor: int = 128, marca: int = 0) -> str:
    """Imagem lisa (sem rosto) em JPEG base64. "marca" muda um pixel para não repetir a foto."""
    img = np.full((480, 480, 3), valor, np.uint8)
    img[marca, marca] = 0
    _, buf = cv2.imencode(".jpg", img)
    return base64.b64encode(buf).decode()


class TestRosto(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rosto.carregar_modelos()

    def test_giro_de_frente_e_virado(self):
        # x, y, w, h, olho dir (x,y), olho esq (x,y), nariz (x,y), boca dir, boca esq, confiança
        frente = np.array([0, 0, 100, 100, 40, 50, 60, 50, 50, 65, 42, 80, 58, 80, 0.99], np.float32)
        virado = frente.copy()
        virado[8] = 56  # nariz foi para o lado
        self.assertAlmostEqual(rosto.giro(frente), 0.0, places=3)
        self.assertGreater(abs(rosto.giro(virado)), rosto.VIRADO_MINIMO)

    def test_recusa_foto_repetida(self):
        f = foto()
        with self.assertRaisesRegex(rosto.FotoRuim, "repetidas"):
            rosto.cadastrar([f, f, foto(marca=2)])

    def test_recusa_foto_sem_rosto(self):
        with self.assertRaisesRegex(rosto.FotoRuim, "Não encontramos um rosto"):
            rosto.cadastrar([foto(marca=1), foto(marca=2), foto(marca=3)])

    def test_recusa_foto_escura_e_formato(self):
        with self.assertRaisesRegex(rosto.FotoRuim, "escura"):
            rosto.verificar([foto(10, 1), foto(10, 2)], np.zeros(128, np.float32))
        with self.assertRaisesRegex(rosto.FotoRuim, "JPEG ou PNG"):
            rosto.abrir_foto(base64.b64encode(b"GIF89a" + b"0" * 200).decode(), 1)

    def test_assinatura_vai_e_volta_em_texto(self):
        a = np.random.default_rng(1).random(128).astype(np.float32)
        self.assertTrue(np.array_equal(rosto.de_texto(rosto.para_texto(a)), a))
        with self.assertRaises(ValueError):
            rosto.de_texto(base64.b64encode(b"123").decode())


if __name__ == "__main__":
    unittest.main()
