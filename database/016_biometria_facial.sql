-- ============================================================
-- PARABON BANK - migração 016: biometria facial (rosto no lugar da senha).
--
-- biometria_facial  um cadastro de rosto por usuário. Guarda só a "assinatura" do rosto
--                   (128 números), CIFRADA pelo serviço de criptografia, com impressão digital
--                   (HMAC) que prova que ninguém trocou. NUNCA guarda foto.
--                   É dado sensível (LGPD, art. 11): exige consentimento (data registrada) e pode ser
--                   APAGADO pela pessoa a qualquer momento (o cifrado vira NULL; fica só o registro).
--                   5 rostos não reconhecidos seguidos bloqueiam o uso do rosto por 15 minutos.
-- biometria_token   o "passe" que o rosto confirmado gera: vale 2 minutos e UMA vez, no lugar da senha.
--                   Só o HMAC do passe fica gravado (quem ler o banco não consegue usar).
-- ============================================================

CREATE TABLE IF NOT EXISTS biometria_facial (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    usuario_id          BIGINT UNSIGNED NOT NULL,
    cliente_id          BIGINT UNSIGNED NOT NULL,
    template_cifrado    TEXT NULL,                          -- assinatura do rosto, cifrada (NULL depois de apagar)
    impressao           CHAR(64) NULL,                      -- HMAC da assinatura (integridade)
    qualidade           DECIMAL(4,3) NULL,
    versao              VARCHAR(30) NOT NULL,
    status              ENUM('ATIVA','APAGADA') NOT NULL DEFAULT 'ATIVA',
    consentimento_em    DATETIME NOT NULL,
    falhas_seguidas     TINYINT UNSIGNED NOT NULL DEFAULT 0,
    bloqueada_ate       DATETIME NULL,
    ultimo_uso          DATETIME NULL,
    criado_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_biometria_usuario (usuario_id),
    KEY idx_biometria_cliente (cliente_id),
    CONSTRAINT fk_biometria_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_biometria_ativa CHECK (status <> 'ATIVA' OR (template_cifrado IS NOT NULL AND impressao IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biometria_token (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    usuario_id      BIGINT UNSIGNED NOT NULL,
    token_hash      CHAR(64) NOT NULL,
    acao            VARCHAR(40) NOT NULL,
    expira_em       DATETIME NOT NULL,
    usado_em        DATETIME NULL,
    criado_em       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_biometria_token (token_hash),
    KEY idx_biometria_token_usuario (usuario_id, expira_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.biometria_facial TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.biometria_token  TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;
