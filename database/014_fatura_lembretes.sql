-- ============================================================
-- PARABON BANK - migração 014: fatura do cartão de crédito e lembretes de pagamento.
--
-- fatura_config      dia de vencimento escolhido por cliente (1, 5, 10, 15, 20 ou 25). A fatura
--                    fecha 7 dias antes do vencimento (compras depois disso vão para a próxima).
-- cartao_fatura      uma fatura por cliente por mês (referência AAAA-MM). Situação:
--                    ABERTA (recebendo compras), FECHADA (esperando pagamento), PAGA, ROLADA
--                    (não foi paga inteira no vencimento: o que faltou foi para a próxima com juros).
-- cartao_compra      cada compra feita com um cartão (à vista ou parcelada). Nome da loja CIFRADO.
-- fatura_lancamento  cada linha da fatura: parcela de compra, pagamento, saldo anterior, juros do
--                    rotativo, IOF, multa e mora. Valor positivo = dívida; negativo = crédito.
--                    A soma de TODOS os lançamentos de um cliente = quanto ele deve no cartão
--                    (é o "limite usado"). Descrição CIFRADA.
-- lembrete_config    o que entra nos lembretes e em quantos dias à frente.
-- lembrete           lembretes que a própria pessoa cria (ex.: aluguel todo dia 5). Título CIFRADO.
--
-- O app insere e atualiza; nunca apaga (o histórico da fatura fica).
-- ============================================================

CREATE TABLE IF NOT EXISTS fatura_config (
    cliente_id        BIGINT UNSIGNED NOT NULL,
    dia_vencimento    TINYINT UNSIGNED NOT NULL DEFAULT 10,
    atualizado_em     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (cliente_id),
    CONSTRAINT fk_fatura_config_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_fatura_config_dia CHECK (dia_vencimento IN (1, 5, 10, 15, 20, 25))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cartao_fatura (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    cliente_id          BIGINT UNSIGNED NOT NULL,
    conta_id            BIGINT UNSIGNED NOT NULL,
    referencia          CHAR(7) NOT NULL,                    -- AAAA-MM (mês do vencimento)
    fechamento          DATE NOT NULL,
    vencimento          DATE NOT NULL,
    status              ENUM('ABERTA','FECHADA','PAGA','ROLADA') NOT NULL DEFAULT 'ABERTA',
    criada_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizada_em       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cartao_fatura_mes (cliente_id, referencia),
    KEY idx_cartao_fatura_status (status, vencimento),
    CONSTRAINT fk_cartao_fatura_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_cartao_fatura_conta FOREIGN KEY (conta_id) REFERENCES conta (id),
    CONSTRAINT chk_cartao_fatura_datas CHECK (fechamento < vencimento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cartao_compra (
    id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    codigo                  CHAR(20) NOT NULL,                -- CMP-AAAAMMDD-XXXXXX
    cartao_id               BIGINT UNSIGNED NOT NULL,
    cliente_id              BIGINT UNSIGNED NOT NULL,         -- dono do cartão (quem paga a fatura)
    estabelecimento_cifrado VARCHAR(1200) NOT NULL,
    categoria               ENUM('MERCADO','RESTAURANTE','TRANSPORTE','COMBUSTIVEL','SAUDE','LAZER',
                                 'SERVICOS','COMPRAS','EDUCACAO','VIAGEM','OUTROS') NOT NULL DEFAULT 'OUTROS',
    valor                   DECIMAL(15,2) NOT NULL,
    parcelas                TINYINT UNSIGNED NOT NULL DEFAULT 1,
    data_compra             DATETIME NOT NULL,
    status                  ENUM('APROVADA','ESTORNADA') NOT NULL DEFAULT 'APROVADA',
    criada_em               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cartao_compra_codigo (codigo),
    KEY idx_cartao_compra_cartao (cartao_id, data_compra),
    CONSTRAINT fk_cartao_compra_cartao FOREIGN KEY (cartao_id) REFERENCES cartao_emitido (id),
    CONSTRAINT fk_cartao_compra_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_cartao_compra_valor CHECK (valor > 0 AND parcelas BETWEEN 1 AND 12)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fatura_lancamento (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    fatura_id           BIGINT UNSIGNED NOT NULL,
    compra_id           BIGINT UNSIGNED NULL,
    tipo                ENUM('COMPRA','ESTORNO','PAGAMENTO','SALDO_ANTERIOR','SALDO_TRANSFERIDO',
                             'JUROS_ROTATIVO','IOF','MULTA','MORA') NOT NULL,
    descricao_cifrada   VARCHAR(1200) NOT NULL,
    valor               DECIMAL(15,2) NOT NULL,               -- positivo = dívida, negativo = crédito
    parcela_numero      TINYINT UNSIGNED NULL,
    parcela_total       TINYINT UNSIGNED NULL,
    data                DATE NOT NULL,
    transacao_id        BIGINT UNSIGNED NULL,                 -- pagamento: a saída da conta
    criado_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_fatura_lancamento_fatura (fatura_id, data),
    CONSTRAINT fk_fatura_lancamento_fatura FOREIGN KEY (fatura_id) REFERENCES cartao_fatura (id),
    CONSTRAINT fk_fatura_lancamento_compra FOREIGN KEY (compra_id) REFERENCES cartao_compra (id),
    CONSTRAINT fk_fatura_lancamento_transacao FOREIGN KEY (transacao_id) REFERENCES transacao (id),
    CONSTRAINT chk_fatura_lancamento_valor CHECK (valor <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lembrete_config (
    cliente_id          BIGINT UNSIGNED NOT NULL,
    janela_dias         TINYINT UNSIGNED NOT NULL DEFAULT 7,
    incluir_boletos     TINYINT(1) NOT NULL DEFAULT 1,
    incluir_fatura      TINYINT(1) NOT NULL DEFAULT 1,
    incluir_seguros     TINYINT(1) NOT NULL DEFAULT 1,
    incluir_pessoais    TINYINT(1) NOT NULL DEFAULT 1,
    mostrar_vencidos    TINYINT(1) NOT NULL DEFAULT 1,
    atualizado_em       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (cliente_id),
    CONSTRAINT fk_lembrete_config_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_lembrete_config_janela CHECK (janela_dias IN (3, 7, 15, 30))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lembrete (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    cliente_id          BIGINT UNSIGNED NOT NULL,
    titulo_cifrado      VARCHAR(1200) NOT NULL,
    valor               DECIMAL(15,2) NULL,
    data                DATE NOT NULL,                        -- 1ª data (no mensal, o dia se repete)
    recorrencia         ENUM('UNICO','MENSAL') NOT NULL DEFAULT 'UNICO',
    concluido_ate       DATE NULL,                            -- última data marcada como paga
    ativo               TINYINT(1) NOT NULL DEFAULT 1,
    criado_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_lembrete_cliente (cliente_id, ativo),
    CONSTRAINT fk_lembrete_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_lembrete_valor CHECK (valor IS NULL OR valor > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Movimentação nova no extrato: pagamento de fatura.
ALTER TABLE transacao
    MODIFY tipo ENUM('DEPOSITO','SAQUE','PIX_ENVIADO','PIX_RECEBIDO','TED','DOC','TRANSFERENCIA','PAGAMENTO',
                     'ESTORNO','TARIFA','RENDIMENTO',
                     'COBRANCA_PAGA','COBRANCA_RECEBIDA','EMPRESTIMO_CREDITO','EMPRESTIMO_PARCELA',
                     'EMPRESTIMO_QUITACAO','EMPRESTIMO_DEVOLUCAO',
                     'SEGURO_PREMIO','SEGURO_ESTORNO','SEGURO_INDENIZACAO',
                     'FATURA_PAGAMENTO') NOT NULL;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.fatura_config     TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cartao_fatura     TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cartao_compra     TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.fatura_lancamento TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.lembrete_config   TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.lembrete          TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;
