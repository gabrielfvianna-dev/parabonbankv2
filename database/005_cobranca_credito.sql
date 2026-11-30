-- ============================================================
-- PARABON BANK - MIGRAÇÃO 005: COBRANÇAS, CRÉDITO E DESCRIÇÕES CIFRADAS
-- Executar como administrador (root). Use: database\aplicar_005.ps1
-- (faz backup, executa este arquivo e cifra as descrições que já existem).
--
-- O que muda:
--   cobranca                  NOVA. Um cliente cobra outro ("fatura de mentirinha"); o outro paga ou recusa.
--   transacao.tipo            ganha COBRANCA_PAGA, COBRANCA_RECEBIDA, EMPRESTIMO_CREDITO, EMPRESTIMO_PARCELA.
--   transacao/pix             ganham descricao_cifrada: o texto da movimentação (que tem nomes de pessoas)
--                             passa a ser guardado cifrado (AES-256-GCM). A coluna antiga fica vazia.
--   emprestimo                ganha empregador_cliente_id (a empresa que paga o salário, no consignado CLT).
--   parcela_emprestimo        ganha índice para o débito automático do consignado.
--   parabon_api               ganha acesso só ao que precisa nas tabelas novas/usadas.
--
-- Valores em dinheiro NÃO são cifrados: o banco precisa deles para somar, conferir saldo
-- e aplicar as regras (CHECK). Quem pode ler é só o usuário da aplicação, com permissão mínima.
-- ============================================================

USE sistema_bancario;

-- ------------------------------------------------------------
-- 1. Cobranças entre clientes
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cobranca (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    codigo                CHAR(20) NOT NULL,                 -- identificador mostrado no app (COB...)
    emissor_cliente_id    BIGINT UNSIGNED NOT NULL,          -- quem cobra
    emissor_conta_id      BIGINT UNSIGNED NOT NULL,          -- conta que recebe
    pagador_cliente_id    BIGINT UNSIGNED NOT NULL,          -- quem deve pagar
    pagador_conta_id      BIGINT UNSIGNED NULL,              -- conta que pagou (preenchida no pagamento)
    valor                 DECIMAL(15,2) NOT NULL,
    descricao_cifrada     VARCHAR(1200) NULL,                -- texto da cobrança, cifrado
    vencimento            DATE NOT NULL,
    status                ENUM('PENDENTE','PAGA','RECUSADA','CANCELADA') NOT NULL DEFAULT 'PENDENTE',
    criada_em             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizada_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    paga_em               DATETIME NULL,
    transacao_pagador_id  BIGINT UNSIGNED NULL,
    transacao_emissor_id  BIGINT UNSIGNED NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cobranca_codigo (codigo),
    KEY idx_cobranca_pagador (pagador_cliente_id, status),
    KEY idx_cobranca_emissor (emissor_cliente_id, status),
    CONSTRAINT fk_cobranca_emissor FOREIGN KEY (emissor_cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_cobranca_emissor_conta FOREIGN KEY (emissor_conta_id) REFERENCES conta (id),
    CONSTRAINT fk_cobranca_pagador FOREIGN KEY (pagador_cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_cobranca_pagador_conta FOREIGN KEY (pagador_conta_id) REFERENCES conta (id),
    CONSTRAINT fk_cobranca_trans_pagador FOREIGN KEY (transacao_pagador_id) REFERENCES transacao (id),
    CONSTRAINT fk_cobranca_trans_emissor FOREIGN KEY (transacao_emissor_id) REFERENCES transacao (id),
    CONSTRAINT chk_cobranca_valor CHECK (valor > 0),
    CONSTRAINT chk_cobranca_pessoas CHECK (emissor_cliente_id <> pagador_cliente_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- 2. Movimentações: tipos novos e descrição cifrada
-- ------------------------------------------------------------
ALTER TABLE transacao
    MODIFY tipo ENUM('DEPOSITO','SAQUE','PIX_ENVIADO','PIX_RECEBIDO','TED','DOC','TRANSFERENCIA','PAGAMENTO',
                     'ESTORNO','TARIFA','RENDIMENTO',
                     'COBRANCA_PAGA','COBRANCA_RECEBIDA','EMPRESTIMO_CREDITO','EMPRESTIMO_PARCELA') NOT NULL,
    ADD COLUMN descricao_cifrada VARCHAR(1200) NULL AFTER descricao;

ALTER TABLE pix
    ADD COLUMN descricao_cifrada VARCHAR(1200) NULL AFTER descricao;

-- ------------------------------------------------------------
-- 3. Empréstimo: empregador do consignado e índices
-- ------------------------------------------------------------
ALTER TABLE emprestimo
    ADD COLUMN empregador_cliente_id BIGINT UNSIGNED NULL AFTER conta_id,
    ADD KEY idx_emprestimo_cliente_status (cliente_id, status),
    ADD CONSTRAINT fk_emprestimo_empregador FOREIGN KEY (empregador_cliente_id) REFERENCES cliente (id);

ALTER TABLE parcela_emprestimo
    ADD KEY idx_parcela_status_vencimento (status, vencimento);

-- ------------------------------------------------------------
-- 4. Permissões mínimas para os módulos (parabon_api)
-- ------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cobranca           TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.emprestimo         TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.parcela_emprestimo TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT         ON sistema_bancario.analise_credito    TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;

-- Conferência
SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = 'sistema_bancario'
   AND ((TABLE_NAME = 'cobranca' AND COLUMN_NAME = 'codigo')
     OR (TABLE_NAME IN ('transacao','pix') AND COLUMN_NAME = 'descricao_cifrada')
     OR (TABLE_NAME = 'emprestimo' AND COLUMN_NAME = 'empregador_cliente_id'));
