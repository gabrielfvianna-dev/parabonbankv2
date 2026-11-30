-- ============================================================
-- PARABON BANK - MIGRAÇÃO 006: COBRANÇA VIRA BOLETO
-- Executar como administrador (root). Use: database\aplicar_006.ps1 (faz backup antes).
--
-- A cobrança passa a ser um boleto de verdade (padrão FEBRABAN):
--   codigo_barras    44 dígitos (banco 999, moeda, DV, fator de vencimento, valor, nosso número)
--   linha_digitavel  47 dígitos, o que a pessoa digita ou cola em "Pagar"
-- Os dois são únicos. Não são dados pessoais (só valor, vencimento e um número sorteado),
-- por isso ficam em texto: é por eles que o boleto é encontrado na hora de pagar.
-- ============================================================

USE sistema_bancario;

ALTER TABLE cobranca
    ADD COLUMN codigo_barras CHAR(44) NULL AFTER codigo,
    ADD COLUMN linha_digitavel CHAR(47) NULL AFTER codigo_barras,
    ADD CONSTRAINT uq_cobranca_codigo_barras UNIQUE (codigo_barras),
    ADD CONSTRAINT uq_cobranca_linha UNIQUE (linha_digitavel),
    ADD CONSTRAINT chk_cobranca_codigo_barras CHECK (codigo_barras IS NULL OR codigo_barras REGEXP '^[0-9]{44}$'),
    ADD CONSTRAINT chk_cobranca_linha CHECK (linha_digitavel IS NULL OR linha_digitavel REGEXP '^[0-9]{47}$');

-- Cobranças criadas antes (sem boleto) deixam de valer: são canceladas.
UPDATE cobranca SET status = 'CANCELADA' WHERE codigo_barras IS NULL AND status = 'PENDENTE';

SELECT COLUMN_NAME FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario' AND TABLE_NAME = 'cobranca'
   AND COLUMN_NAME IN ('codigo_barras','linha_digitavel');
