-- ============================================================
-- PARABON BANK - MIGRAÇÃO 003: REMOVE OS DADOS EM TEXTO PURO
-- Executar como administrador (root), DEPOIS de:
--   1) 001_seguranca_estrutura.sql e 002_usuarios.sql
--   2) python -m app.migrar_dados  (em backend/autenticacao)
--
-- Faça backup antes. Cada ALTER é atômico: se algum registro ainda não
-- estiver cifrado, o NOT NULL falha e nada daquela tabela é apagado.
-- ============================================================

USE sistema_bancario;

-- Conferência prévia: as três contagens devem ser 0.
SELECT 'cliente sem cifra' AS verificacao, COUNT(*) AS registros
  FROM cliente WHERE cpf_hash IS NULL OR cpf_cifrado IS NULL OR email_hash IS NULL OR email_cifrado IS NULL
UNION ALL
SELECT 'chave_pix sem cifra', COUNT(*) FROM chave_pix WHERE chave_hash IS NULL OR chave_cifrada IS NULL
UNION ALL
SELECT 'pix sem cifra', COUNT(*) FROM pix WHERE chave_destino IS NOT NULL AND chave_destino_cifrada IS NULL;

-- cliente: a regra de formato do CPF passa a ser validada pelo backend antes de cifrar.
ALTER TABLE cliente DROP CHECK chk_cliente_cpf_formato;

ALTER TABLE cliente
    MODIFY cpf_hash CHAR(64) NOT NULL,
    MODIFY cpf_cifrado VARCHAR(512) NOT NULL,
    MODIFY email_hash CHAR(64) NOT NULL,
    MODIFY email_cifrado VARCHAR(512) NOT NULL,
    DROP COLUMN cpf,
    DROP COLUMN email,
    DROP COLUMN telefone;

ALTER TABLE chave_pix
    MODIFY chave_hash CHAR(64) NOT NULL,
    MODIFY chave_cifrada VARCHAR(512) NOT NULL,
    DROP COLUMN chave;

ALTER TABLE pix
    DROP COLUMN chave_destino;

-- Conferência final: nenhuma coluna em texto puro deve aparecer.
SELECT TABLE_NAME, COLUMN_NAME
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario'
   AND ((TABLE_NAME = 'cliente' AND COLUMN_NAME IN ('cpf','email','telefone'))
     OR (TABLE_NAME = 'chave_pix' AND COLUMN_NAME = 'chave')
     OR (TABLE_NAME = 'pix' AND COLUMN_NAME = 'chave_destino'));
