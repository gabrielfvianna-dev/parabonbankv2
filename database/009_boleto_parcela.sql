-- ============================================================
-- PARABON BANK - MIGRAÇÃO 009: TODA PARCELA DE EMPRÉSTIMO TEM BOLETO (CARNÊ)
-- Executar como administrador (root). Use: database\aplicar_009.ps1 (faz backup antes).
--
-- Ao contratar, o Parabon Bank emite um boleto para cada parcela (o carnê inteiro).
--   cobranca.parcela_emprestimo_id   liga o boleto à parcela (um boleto por parcela)
--   emissor_cliente_id / emissor_conta_id passam a aceitar vazio: no boleto de parcela quem
--   emite é o próprio banco (não um cliente). Regra: todo boleto tem um cliente emissor OU
--   é boleto de parcela.
-- Nos empréstimos com débito automático, o boleto fica "programado" e o débito dá baixa nele.
-- Os boletos das parcelas que já existem são emitidos pelos módulos quando sobem.
-- ============================================================

USE sistema_bancario;

-- As chaves estrangeiras saem e voltam: o MySQL não deixa mudar coluna com chave estrangeira no meio.
ALTER TABLE cobranca
    DROP FOREIGN KEY fk_cobranca_emissor,
    DROP FOREIGN KEY fk_cobranca_emissor_conta;

ALTER TABLE cobranca
    MODIFY emissor_cliente_id BIGINT UNSIGNED NULL,
    MODIFY emissor_conta_id BIGINT UNSIGNED NULL,
    ADD CONSTRAINT fk_cobranca_emissor FOREIGN KEY (emissor_cliente_id) REFERENCES cliente (id),
    ADD CONSTRAINT fk_cobranca_emissor_conta FOREIGN KEY (emissor_conta_id) REFERENCES conta (id),
    ADD COLUMN parcela_emprestimo_id BIGINT UNSIGNED NULL AFTER status,
    ADD CONSTRAINT uq_cobranca_parcela UNIQUE (parcela_emprestimo_id),
    ADD CONSTRAINT fk_cobranca_parcela FOREIGN KEY (parcela_emprestimo_id) REFERENCES parcela_emprestimo (id),
    ADD CONSTRAINT chk_cobranca_origem CHECK (emissor_cliente_id IS NOT NULL OR parcela_emprestimo_id IS NOT NULL);

SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario' AND TABLE_NAME = 'cobranca'
   AND COLUMN_NAME IN ('emissor_cliente_id','emissor_conta_id','parcela_emprestimo_id');
