-- ============================================================
-- PARABON BANK - MIGRAÇÃO 001: ESTRUTURA DE SEGURANÇA
-- Executar como administrador (root), no banco sistema_bancario já criado.
--
-- 1) Cria colunas para guardar CPF, e-mail, telefone e chaves Pix cifrados
--    (AES-256-GCM) e seus índices cegos (HMAC-SHA256, usados em buscas e UNIQUE).
-- Os usuários com privilégio mínimo ficam em 002_usuarios.sql.
--
-- As colunas antigas em texto puro continuam até a migração 002, para que
-- os dados existentes possam ser cifrados antes (python -m app.migrar_dados).
-- Para aplicar tudo de uma vez: database/aplicar_seguranca.ps1
-- ============================================================

USE sistema_bancario;

-- ------------------------------------------------------------
-- 1. Colunas cifradas
-- ------------------------------------------------------------

-- cliente: CPF e e-mail precisam de índice (login e duplicidade); telefone, só cifra.
ALTER TABLE cliente
    ADD COLUMN cpf_hash CHAR(64) NULL AFTER cpf,
    ADD COLUMN cpf_cifrado VARCHAR(512) NULL AFTER cpf_hash,
    ADD COLUMN email_hash CHAR(64) NULL AFTER email,
    ADD COLUMN email_cifrado VARCHAR(512) NULL AFTER email_hash,
    ADD COLUMN telefone_cifrado VARCHAR(512) NULL AFTER telefone,
    ADD CONSTRAINT uq_cliente_cpf_hash UNIQUE (cpf_hash),
    ADD CONSTRAINT uq_cliente_email_hash UNIQUE (email_hash),
    ADD CONSTRAINT chk_cliente_cpf_hash CHECK (cpf_hash IS NULL OR cpf_hash REGEXP '^[0-9a-f]{64}$'),
    ADD CONSTRAINT chk_cliente_email_hash CHECK (email_hash IS NULL OR email_hash REGEXP '^[0-9a-f]{64}$');

-- chave_pix: a chave (CPF, e-mail, telefone ou aleatória) é buscada no envio de Pix.
ALTER TABLE chave_pix
    ADD COLUMN chave_hash CHAR(64) NULL AFTER chave,
    ADD COLUMN chave_cifrada VARCHAR(512) NULL AFTER chave_hash,
    ADD CONSTRAINT uq_chave_pix_hash UNIQUE (chave_hash),
    ADD CONSTRAINT chk_chave_pix_hash CHECK (chave_hash IS NULL OR chave_hash REGEXP '^[0-9a-f]{64}$');

-- pix: a chave de destino fica só para histórico; não precisa de índice.
ALTER TABLE pix
    ADD COLUMN chave_destino_cifrada VARCHAR(512) NULL AFTER chave_destino;

-- Conferência: as colunas novas devem aparecer.
SELECT TABLE_NAME, COLUMN_NAME
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario'
   AND COLUMN_NAME IN ('cpf_hash','cpf_cifrado','email_hash','email_cifrado','telefone_cifrado',
                       'chave_hash','chave_cifrada','chave_destino_cifrada')
 ORDER BY TABLE_NAME, COLUMN_NAME;
