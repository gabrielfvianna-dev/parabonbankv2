"""Erro padrão: {"message": "...", "errors": {"campo": "..."}} (mesmo formato que o app espera)."""


class ErroApi(Exception):
    def __init__(self, status: int, message: str, errors: dict | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.errors = errors

    def corpo(self) -> dict:
        corpo = {"message": self.message}
        if self.errors:
            corpo["errors"] = self.errors
        return corpo


BLOQUEADO = (
    423,
    "Acesso bloqueado temporariamente por excesso de tentativas. Tente novamente mais tarde.",
)
