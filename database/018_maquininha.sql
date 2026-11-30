-- ============================================================
-- PARABON BANK - migração 018: maquininha no celular (cobrança presencial) e Face Pay em lojas.
-- Precisa da 014 (compras do cartão) e da 016 (biometria) aplicadas antes.
--
-- cobranca_presencial  quem recebe digita o valor e o app vira uma "maquininha": gera um código de
--                      6 dígitos que vale 10 minutos. Quem paga escolhe:
--                        CARTAO  cartão Parabon por aproximação (vira compra na fatura de quem paga)
--                        PIX     saldo da conta de quem paga
--                        FACE    rosto de quem paga, no celular de quem recebe (CPF + rosto, 1 para 1)
--                      Uma cobrança só pode ser paga UMA vez (trava + status).
-- biometria_facial     + face_pay_lojas: a pessoa liga "pagar com o rosto em lojas" (desligado por padrão)
--                      + face_pay_limite: valor máximo por compra com o rosto.
-- ============================================================

CREATE TABLE IF NOT EXISTS cobranca_presencial (
    id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    codigo                  CHAR(6) NOT NULL,                 -- o que quem paga digita
    recebedor_cliente_id    BIGINT UNSIGNED NOT NULL,
    recebedor_conta_id      BIGINT UNSIGNED NOT NULL,
    valor                   DECIMAL(15,2) NOT NULL,
    descricao_cifrada       VARCHAR(1200) NULL,
    status                  ENUM('ABERTA','PAGA','CANCELADA') NOT NULL DEFAULT 'ABERTA',
    metodo                  ENUM('CARTAO','PIX','FACE') NULL,
    pagador_cliente_id      BIGINT UNSIGNED NULL,
    compra_id               BIGINT UNSIGNED NULL,             -- pago com cartão: a compra na fatura
    transacao_pagador_id    BIGINT UNSIGNED NULL,
    transacao_recebedor_id  BIGINT UNSIGNED NULL,
    expira_em               DATETIME NOT NULL,
    criada_em               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    paga_em                 DATETIME NULL,
    atualizada_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_presencial_codigo (codigo, status),
    KEY idx_presencial_recebedor (recebedor_cliente_id, criada_em),
    CONSTRAINT fk_presencial_recebedor FOREIGN KEY (recebedor_cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_presencial_conta FOREIGN KEY (recebedor_conta_id) REFERENCES conta (id),
    CONSTRAINT fk_presencial_pagador FOREIGN KEY (pagador_cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_presencial_compra FOREIGN KEY (compra_id) REFERENCES cartao_compra (id),
    CONSTRAINT fk_presencial_trans_pagador FOREIGN KEY (transacao_pagador_id) REFERENCES transacao (id),
    CONSTRAINT fk_presencial_trans_recebedor FOREIGN KEY (transacao_recebedor_id) REFERENCES transacao (id),
    CONSTRAINT chk_presencial_valor CHECK (valor > 0),
    CONSTRAINT chk_presencial_paga CHECK (status <> 'PAGA' OR (metodo IS NOT NULL AND pagador_cliente_id IS NOT NULL)),
    CONSTRAINT chk_presencial_pessoas CHECK (pagador_cliente_id IS NULL OR pagador_cliente_id <> recebedor_cliente_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE biometria_facial
    ADD COLUMN face_pay_lojas TINYINT(1) NOT NULL DEFAULT 0 AFTER status,
    ADD COLUMN face_pay_limite DECIMAL(15,2) NOT NULL DEFAULT 200.00 AFTER face_pay_lojas;

-- Movimentações novas: pagamento na maquininha (sai de quem paga) e venda recebida (entra em quem recebe).
ALTER TABLE transacao
    MODIFY tipo ENUM('DEPOSITO','SAQUE','PIX_ENVIADO','PIX_RECEBIDO','TED','DOC','TRANSFERENCIA','PAGAMENTO',
                     'ESTORNO','TARIFA','RENDIMENTO',
                     'COBRANCA_PAGA','COBRANCA_RECEBIDA','EMPRESTIMO_CREDITO','EMPRESTIMO_PARCELA',
                     'EMPRESTIMO_QUITACAO','EMPRESTIMO_DEVOLUCAO',
                     'SEGURO_PREMIO','SEGURO_ESTORNO','SEGURO_INDENIZACAO',
                     'FATURA_PAGAMENTO','CONTESTACAO_DEVOLUCAO','CONTESTACAO_DEBITO',
                     'PAGAMENTO_PRESENCIAL','VENDA_RECEBIDA') NOT NULL;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cobranca_presencial TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;
