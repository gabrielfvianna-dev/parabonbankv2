-- ============================================================
-- PARABON BANK - MIGRAÇÃO 004: CONTA EMPRESARIAL (CNPJ)
-- Executar como administrador (root). Use: database\aplicar_cnpj.ps1 (faz backup antes).
--
-- O que muda:
--   cliente.tipo_pessoa   PF (CPF, conta pessoal) ou PJ (CNPJ, conta empresarial).
--                         Todos os clientes que já existem ficam como PF.
--   cliente.cnpj_hash     índice cego do CNPJ (HMAC-SHA256), para login e para não repetir.
--   cliente.cnpj_cifrado  CNPJ cifrado (AES-256-GCM), feito pelo serviço de criptografia.
--   cpf_hash/cpf_cifrado  passam a aceitar vazio, mas só para PJ (regra chk_cliente_documento).
--   conta.tipo_conta      ganha a opção EMPRESARIAL.
--
-- Na conta PJ, os campos do cliente significam:
--   nome_completo   = razão social
--   nome_social     = nome fantasia (opcional)
--   data_nascimento = data de abertura da empresa
--
-- Nada é apagado. A conta CNPJ + CPF (empresa acompanhada por uma pessoa) fica para depois.
-- ============================================================

USE sistema_bancario;

ALTER TABLE cliente
    ADD COLUMN tipo_pessoa ENUM('PF','PJ') NOT NULL DEFAULT 'PF' AFTER id,
    ADD COLUMN cnpj_hash CHAR(64) NULL AFTER cpf_cifrado,
    ADD COLUMN cnpj_cifrado VARCHAR(512) NULL AFTER cnpj_hash,
    MODIFY cpf_hash CHAR(64) NULL,
    MODIFY cpf_cifrado VARCHAR(512) NULL,
    ADD CONSTRAINT uq_cliente_cnpj_hash UNIQUE (cnpj_hash),
    ADD CONSTRAINT chk_cliente_cnpj_hash CHECK (cnpj_hash IS NULL OR cnpj_hash REGEXP '^[0-9a-f]{64}$'),
    -- PF tem CPF e não tem CNPJ; PJ tem CNPJ e não tem CPF. Nunca os dois, nunca nenhum.
    ADD CONSTRAINT chk_cliente_documento CHECK (
        (tipo_pessoa = 'PF' AND cpf_hash IS NOT NULL AND cpf_cifrado IS NOT NULL AND cnpj_hash IS NULL AND cnpj_cifrado IS NULL)
        OR
        (tipo_pessoa = 'PJ' AND cnpj_hash IS NOT NULL AND cnpj_cifrado IS NOT NULL AND cpf_hash IS NULL AND cpf_cifrado IS NULL)
    );

ALTER TABLE conta
    MODIFY tipo_conta ENUM('CORRENTE','POUPANCA','SALARIO','DIGITAL','EMPRESARIAL') NOT NULL;

-- Conferência: as colunas novas devem aparecer e todos os clientes atuais devem estar como PF.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario' AND TABLE_NAME = 'cliente'
   AND COLUMN_NAME IN ('tipo_pessoa','cpf_hash','cpf_cifrado','cnpj_hash','cnpj_cifrado');

SELECT tipo_pessoa, COUNT(*) AS clientes FROM cliente GROUP BY tipo_pessoa;
