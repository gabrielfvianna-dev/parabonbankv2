-- ============================================================
-- PARABON BANK - migração 015: contexto (anotação) e contestação das saídas.
-- Precisa da 014 (compras do cartão) aplicada antes.
--
-- anotacao      a pessoa dá contexto a uma movimentação da conta OU a uma compra do cartão:
--               uma etiqueta (Trabalho, Casa, Família...) e uma anotação curta, CIFRADA.
--               Uma anotação por item (índices únicos).
-- contestacao   reclamação de uma saída, com protocolo e prazo de resposta:
--                 COMPRA_CARTAO  chargeback (até 90 dias). "Não reconheço": bloqueia o cartão e dá
--                                crédito provisório na fatura enquanto analisa.
--                 PIX            MED do Banco Central (Res. BCB 103/2021): golpe, fraude ou falha
--                                operacional, até 80 dias. Procedente: devolve da conta de quem recebeu.
--                 BOLETO         boleto falso, não reconhecido, valor errado ou pago duas vezes.
--                 OUTRA          cobrança indevida (tarifa, mensalidade, parcela...).
--               O relato da pessoa e a resposta do banco ficam CIFRADOS.
-- O app insere e atualiza; nunca apaga.
-- ============================================================

CREATE TABLE IF NOT EXISTS anotacao (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    cliente_id        BIGINT UNSIGNED NOT NULL,
    transacao_id      BIGINT UNSIGNED NULL,
    compra_id         BIGINT UNSIGNED NULL,
    etiqueta          ENUM('TRABALHO','CASA','FAMILIA','ALIMENTACAO','TRANSPORTE','SAUDE','LAZER',
                           'EDUCACAO','PRESENTE','CONTAS','OUTROS') NULL,
    nota_cifrada      VARCHAR(1200) NULL,
    atualizada_em     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_anotacao_transacao (transacao_id),
    UNIQUE KEY uq_anotacao_compra (compra_id),
    KEY idx_anotacao_cliente (cliente_id, etiqueta),
    CONSTRAINT fk_anotacao_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_anotacao_transacao FOREIGN KEY (transacao_id) REFERENCES transacao (id),
    CONSTRAINT fk_anotacao_compra FOREIGN KEY (compra_id) REFERENCES cartao_compra (id),
    CONSTRAINT chk_anotacao_um_item CHECK ((transacao_id IS NULL) <> (compra_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contestacao (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    protocolo             CHAR(20) NOT NULL,                  -- CTS-AAAAMMDD-XXXXXX
    cliente_id            BIGINT UNSIGNED NOT NULL,
    tipo                  ENUM('COMPRA_CARTAO','PIX','BOLETO','OUTRA') NOT NULL,
    transacao_id          BIGINT UNSIGNED NULL,
    compra_id             BIGINT UNSIGNED NULL,
    motivo                VARCHAR(30) NOT NULL,               -- conferido pelas regras de cada tipo
    relato_cifrado        VARCHAR(1200) NOT NULL,
    valor                 DECIMAL(15,2) NOT NULL,             -- quanto está sendo contestado
    credito_provisorio    DECIMAL(15,2) NULL,                 -- cartão: crédito dado enquanto analisa
    cartao_bloqueado      TINYINT(1) NOT NULL DEFAULT 0,
    status                ENUM('EM_ANALISE','PROCEDENTE','PARCIAL','IMPROCEDENTE','CANCELADA') NOT NULL DEFAULT 'EM_ANALISE',
    valor_devolvido       DECIMAL(15,2) NULL,
    resposta_cifrada      VARCHAR(1200) NULL,
    prazo_resposta        DATE NOT NULL,
    criada_em             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decidida_em           DATETIME NULL,
    atualizada_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_contestacao_protocolo (protocolo),
    KEY idx_contestacao_cliente (cliente_id, status),
    KEY idx_contestacao_transacao (transacao_id),
    KEY idx_contestacao_compra (compra_id),
    CONSTRAINT fk_contestacao_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_contestacao_transacao FOREIGN KEY (transacao_id) REFERENCES transacao (id),
    CONSTRAINT fk_contestacao_compra FOREIGN KEY (compra_id) REFERENCES cartao_compra (id),
    CONSTRAINT chk_contestacao_um_item CHECK ((transacao_id IS NULL) <> (compra_id IS NULL)),
    CONSTRAINT chk_contestacao_valor CHECK (valor > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Linhas novas na fatura: crédito provisório da contestação e a volta dele (se não for procedente).
ALTER TABLE fatura_lancamento
    MODIFY tipo ENUM('COMPRA','ESTORNO','PAGAMENTO','SALDO_ANTERIOR','SALDO_TRANSFERIDO',
                     'JUROS_ROTATIVO','IOF','MULTA','MORA','CREDITO_PROVISORIO','CREDITO_REVERTIDO') NOT NULL;

-- Movimentações novas no extrato: devolução por contestação (entra) e devolução cobrada de quem recebeu (sai).
ALTER TABLE transacao
    MODIFY tipo ENUM('DEPOSITO','SAQUE','PIX_ENVIADO','PIX_RECEBIDO','TED','DOC','TRANSFERENCIA','PAGAMENTO',
                     'ESTORNO','TARIFA','RENDIMENTO',
                     'COBRANCA_PAGA','COBRANCA_RECEBIDA','EMPRESTIMO_CREDITO','EMPRESTIMO_PARCELA',
                     'EMPRESTIMO_QUITACAO','EMPRESTIMO_DEVOLUCAO',
                     'SEGURO_PREMIO','SEGURO_ESTORNO','SEGURO_INDENIZACAO',
                     'FATURA_PAGAMENTO','CONTESTACAO_DEVOLUCAO','CONTESTACAO_DEBITO') NOT NULL;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.anotacao    TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.contestacao TO 'parabon_api'@'localhost';
-- Bloquear o cartão na hora da contestação por fraude (a tabela de cartões já tinha UPDATE).
FLUSH PRIVILEGES;
