"""Limite de requisições por IP (janela fixa, em memória)."""

import time


class Limitador:
    def __init__(self, max_chaves: int = 100_000):
        # (grupo, ip, janela) -> [total, expira_em]
        self._contagem: dict[tuple[str, str, int], list[int]] = {}
        self._max_chaves = max_chaves

    def permitir(self, grupo: str, ip: str, maximo: int, janela: int) -> tuple[bool, int]:
        """Retorna (permitido, segundos_para_liberar)."""
        agora = int(time.time())
        indice = agora // janela
        expira_em = (indice + 1) * janela

        if len(self._contagem) >= self._max_chaves:
            self._limpar(agora)

        registro = self._contagem.setdefault((grupo, ip, indice), [0, expira_em])
        registro[0] += 1
        if registro[0] > maximo:
            return False, expira_em - agora
        return True, 0

    def _limpar(self, agora: int) -> None:
        self._contagem = {chave: reg for chave, reg in self._contagem.items() if reg[1] > agora}
        if len(self._contagem) >= self._max_chaves:  # ataque com muitos IPs: recomeça a contagem
            self._contagem.clear()
