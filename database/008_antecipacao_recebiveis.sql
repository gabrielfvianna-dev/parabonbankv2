-- ============================================================
-- PARABON BANK - MIGRAÇÃO 008: ANTECIPAÇÃO DE RECEBÍVEIS
-- Executar como administrador (root). Use: database\aplicar_008.ps1 (faz backup antes).
--
-- A empresa pode receber hoje o valor dos boletos que emitiu e que os clientes ainda vão pagar.
-- cobranca.antecipacao_emprestimo_id liga o boleto ao contrato de antecipação:
--   - um boleto só pode ser antecipado uma vez;
--   - se a empresa desistir do contrato (7 dias), o boleto volta a ficar livre.
-- Nada é apagado. Os empréstimos já existentes não mudam.
-- ============================================================

USE sistema_bancario;

ALTER TABLE cobranca
    ADD COLUMN antecipacao_emprestimo_id BIGINT UNSIGNED NULL AFTER status,
    ADD KEY idx_cobranca_antecipacao (antecipacao_emprestimo_id),
    ADD CONSTRAINT fk_cobranca_antecipacao FOREIGN KEY (antecipacao_emprestimo_id) REFERENCES emprestimo (id);

SELECT COLUMN_NAME FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario' AND TABLE_NAME = 'cobranca' AND COLUMN_NAME = 'antecipacao_emprestimo_id';
