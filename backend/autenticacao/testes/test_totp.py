"""Testes do código de duas etapas (TOTP) com o vetor oficial da RFC 6238."""

import base64

from app import totp

# Segredo da RFC 6238 (ASCII "12345678901234567890") em base32.
SEGREDO = base64.b32encode(b"12345678901234567890").decode().rstrip("=")


def test_vetor_oficial_da_rfc():
    # Tempo 59 s -> período 1 -> 94287082 (8 dígitos) -> últimos 6: 287082
    assert totp.codigo_do_periodo(SEGREDO, 1) == "287082"
    # Tempo 1111111109 -> 07081804 -> 081804
    assert totp.codigo_do_periodo(SEGREDO, 1111111109 // 30) == "081804"


def test_aceita_relogio_um_pouco_fora_e_nao_repete():
    agora = 1111111109
    codigo = totp.codigo_do_periodo(SEGREDO, agora // 30 - 1)  # celular 30 s atrasado
    periodo = totp.conferir(SEGREDO, codigo, 0, agora=agora)
    assert periodo == agora // 30 - 1
    # O mesmo código (mesmo período) não vale de novo.
    assert totp.conferir(SEGREDO, codigo, periodo, agora=agora) is None
    # Código errado, curto ou com letras: não.
    assert totp.conferir(SEGREDO, "000000", 0, agora=agora) is None or totp.codigo_do_periodo(SEGREDO, agora // 30) == "000000"
    assert totp.conferir(SEGREDO, "12345", 0, agora=agora) is None
    assert totp.conferir(SEGREDO, "abcdef", 0, agora=agora) is None


def test_segredo_link_e_reserva():
    s = totp.novo_segredo()
    assert len(s) == 32 and s.isalnum()
    assert totp.link_do_app(s, "Ana").startswith("otpauth://totp/Parabon%20Bank%3AAna?secret=")
    codigos = totp.codigos_de_reserva()
    assert len(codigos) == 8 and len(set(codigos)) == 8
    assert all(len(c) == 11 and c[5] == "-" for c in codigos)
    assert totp.normalizar_reserva(" abcde-fghjk ") == "ABCDEFGHJK"
