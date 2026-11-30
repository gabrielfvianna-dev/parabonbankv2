-- ============================================================
-- PARABON BANK - MIGRAÇÃO 007: CRÉDITO COMO NOS BANCOS (IOF, CET, CONTRATO, QUITAÇÃO, ARREPENDIMENTO)
-- Executar como administrador (root). Use: database\aplicar_007.ps1 (faz backup antes).
--
-- emprestimo
--   valor_liberado      o que cai na conta da pessoa
--   iof                 IOF da operação (financiado junto com o empréstimo)
--   valor_financiado    valor_liberado + iof (base dos juros e das parcelas)
--   cet_mensal/anual    Custo Efetivo Total (% ao mês / ao ano), mostrado antes de contratar
--   contrato_cifrado    a CCB inteira (todas as condições e o cronograma), cifrada (AES-256-GCM)
--   contrato_impressao  impressão digital (HMAC) do contrato: prova que ele não foi alterado
--   aceite_em           quando a pessoa aceitou o contrato (com senha)
--   encerrado_em        quitação antecipada ou desistência
-- parcela_emprestimo
--   desconto            desconto dos juros futuros na quitação antecipada (CDC art. 52 §2º)
-- transacao.tipo        ganha EMPRESTIMO_QUITACAO e EMPRESTIMO_DEVOLUCAO (arrependimento)
-- ============================================================

USE sistema_bancario;

ALTER TABLE emprestimo
    ADD COLUMN valor_liberado DECIMAL(15,2) NULL AFTER valor_aprovado,
    ADD COLUMN iof DECIMAL(15,2) NULL AFTER valor_liberado,
    ADD COLUMN valor_financiado DECIMAL(15,2) NULL AFTER iof,
    ADD COLUMN cet_mensal DECIMAL(9,4) NULL AFTER taxa_juros,
    ADD COLUMN cet_anual DECIMAL(9,4) NULL AFTER cet_mensal,
    ADD COLUMN contrato_cifrado MEDIUMTEXT NULL,
    ADD COLUMN contrato_impressao CHAR(64) NULL,
    ADD COLUMN aceite_em DATETIME NULL,
    ADD COLUMN encerrado_em DATETIME NULL,
    ADD CONSTRAINT chk_emprestimo_iof CHECK (iof IS NULL OR iof >= 0);

ALTER TABLE parcela_emprestimo
    ADD COLUMN desconto DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER multa,
    ADD CONSTRAINT chk_parcela_desconto CHECK (desconto >= 0);

ALTER TABLE transacao
    MODIFY tipo ENUM('DEPOSITO','SAQUE','PIX_ENVIADO','PIX_RECEBIDO','TED','DOC','TRANSFERENCIA','PAGAMENTO',
                     'ESTORNO','TARIFA','RENDIMENTO',
                     'COBRANCA_PAGA','COBRANCA_RECEBIDA','EMPRESTIMO_CREDITO','EMPRESTIMO_PARCELA',
                     'EMPRESTIMO_QUITACAO','EMPRESTIMO_DEVOLUCAO') NOT NULL;

SELECT COLUMN_NAME FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario'
   AND ((TABLE_NAME = 'emprestimo' AND COLUMN_NAME IN ('iof','cet_anual','contrato_cifrado'))
     OR (TABLE_NAME = 'parcela_emprestimo' AND COLUMN_NAME = 'desconto'));
