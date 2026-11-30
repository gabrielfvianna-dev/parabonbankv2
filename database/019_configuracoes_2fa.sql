-- ============================================================
-- PARABON BANK - migração 019: configurações e autenticação em duas etapas (2FA).
--
-- usuario_dois_fatores   2FA por app autenticador (Google Authenticator, Microsoft Authenticator, Authy...):
--                        código de 6 dígitos que muda a cada 30 s (TOTP, RFC 6238).
--                        O segredo fica CIFRADO (AES-256-GCM, serviço de criptografia).
--                        ultimo_passo: o mesmo código nunca vale duas vezes (anti-repetição).
-- usuario_codigo_reserva 8 códigos de reserva (para quando perder o celular). Só o HMAC fica guardado;
--                        cada um vale uma vez.
-- login_desafio          login com 2FA ativo: depois da senha certa, o app recebe um "desafio" (5 min,
--                        5 tentativas) e só ganha a sessão depois do código. Só o HMAC do desafio fica guardado.
-- sessao                 + ip e ultimo_uso, para a tela "Aparelhos conectados".
-- ============================================================

CREATE TABLE IF NOT EXISTS usuario_dois_fatores (
    usuario_id        BIGINT UNSIGNED NOT NULL,
    segredo_cifrado   VARCHAR(1200) NULL,                   -- NULL depois de desativar (apagado de verdade)
    status            ENUM('PENDENTE','ATIVO','DESATIVADO') NOT NULL DEFAULT 'PENDENTE',
    ultimo_passo      BIGINT NOT NULL DEFAULT 0,
    criado_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ativado_em        DATETIME NULL,
    atualizado_em     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (usuario_id),
    CONSTRAINT fk_2fa_usuario FOREIGN KEY (usuario_id) REFERENCES usuario_acesso (id),
    CONSTRAINT chk_2fa_ativo CHECK (status = 'DESATIVADO' OR segredo_cifrado IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS usuario_codigo_reserva (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    usuario_id    BIGINT UNSIGNED NOT NULL,
    codigo_hash   CHAR(64) NOT NULL,
    usado_em      DATETIME NULL,
    criado_em     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_codigo_reserva (codigo_hash),
    KEY idx_codigo_reserva_usuario (usuario_id, usado_em),
    CONSTRAINT fk_codigo_reserva_usuario FOREIGN KEY (usuario_id) REFERENCES usuario_acesso (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS login_desafio (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    usuario_id    BIGINT UNSIGNED NOT NULL,
    desafio_hash  CHAR(64) NOT NULL,
    tentativas    TINYINT UNSIGNED NOT NULL DEFAULT 0,
    expira_em     DATETIME NOT NULL,
    usado_em      DATETIME NULL,
    ip            VARCHAR(45) NULL,
    criado_em     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_login_desafio (desafio_hash),
    KEY idx_login_desafio_usuario (usuario_id, expira_em),
    CONSTRAINT fk_login_desafio_usuario FOREIGN KEY (usuario_id) REFERENCES usuario_acesso (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE sessao
    ADD COLUMN ip VARCHAR(45) NULL AFTER token_hash,
    ADD COLUMN ultimo_uso DATETIME NULL AFTER criado_em;

-- O serviço de autenticação (usuário parabon_auth) é quem cuida de senha, login e 2FA.
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.usuario_dois_fatores   TO 'parabon_auth'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.usuario_codigo_reserva TO 'parabon_auth'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.login_desafio          TO 'parabon_auth'@'localhost';
FLUSH PRIVILEGES;
