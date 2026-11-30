-- ============================================================
-- PARABON BANK - migração 013: seguros (área "Proteção").
--
-- Produtos: VIDA, CELULAR, CARTAO_PIX (golpe/roubo/coação) e EMPRESA (só conta CNPJ).
--
-- seguro_apolice    a apólice contratada. A apólice inteira (JSON) fica CIFRADA, com impressão digital
--                   (HMAC) para provar que ninguém mexeu. Detalhes sensíveis (beneficiários, IMEI do
--                   celular, endereço da empresa) também ficam cifrados. bem_indice = HMAC do IMEI,
--                   para impedir dois seguros ativos do mesmo aparelho sem guardar o IMEI aberto.
-- seguro_pagamento  uma linha por mensalidade paga. UNIQUE (apólice, competência): o mesmo mês nunca
--                   é cobrado duas vezes, nem se duas cobranças rodarem ao mesmo tempo.
-- seguro_sinistro   pedidos de indenização ("acionar o seguro"), com o relato cifrado.
--
-- O app pode inserir e atualizar, nunca apagar: cancelar é mudar o status, e o histórico fica.
-- ============================================================

CREATE TABLE IF NOT EXISTS seguro_apolice (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    numero                CHAR(20) NOT NULL,                   -- APL-AAAAMMDD-XXXXXX
    cliente_id            BIGINT UNSIGNED NOT NULL,
    conta_id              BIGINT UNSIGNED NOT NULL,            -- conta que paga a mensalidade
    produto               ENUM('VIDA','CELULAR','CARTAO_PIX','EMPRESA') NOT NULL,
    plano                 VARCHAR(20) NOT NULL,
    capital               DECIMAL(15,2) NOT NULL,              -- valor máximo de cobertura
    premio_liquido        DECIMAL(15,2) NOT NULL,              -- mensalidade sem IOF
    iof                   DECIMAL(15,2) NOT NULL,
    premio_total          DECIMAL(15,2) NOT NULL,              -- o que sai da conta por mês
    detalhes_cifrados     MEDIUMTEXT NOT NULL,                 -- JSON cifrado (beneficiários, aparelho, endereço...)
    bem_indice            CHAR(64) NULL,                       -- HMAC do IMEI (só celular)
    apolice_cifrada       MEDIUMTEXT NOT NULL,                 -- apólice completa cifrada
    apolice_impressao     CHAR(64) NOT NULL,                   -- HMAC da apólice (integridade)
    status                ENUM('ATIVA','SUSPENSA','CANCELADA') NOT NULL DEFAULT 'ATIVA',
    motivo_cancelamento   ENUM('CLIENTE','ARREPENDIMENTO','INADIMPLENCIA','SINISTRO_INDENIZADO') NULL,
    inicio_vigencia       DATE NOT NULL,
    proximo_vencimento    DATE NOT NULL,
    suspensa_desde        DATE NULL,
    aceite_em             DATETIME NOT NULL,
    cancelada_em          DATETIME NULL,
    versao_regras         VARCHAR(30) NOT NULL,
    criada_em             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizada_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_seguro_apolice_numero (numero),
    KEY idx_seguro_apolice_cliente (cliente_id, status),
    KEY idx_seguro_apolice_cobranca (status, proximo_vencimento),
    KEY idx_seguro_apolice_bem (bem_indice, status),
    CONSTRAINT fk_seguro_apolice_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_seguro_apolice_conta FOREIGN KEY (conta_id) REFERENCES conta (id),
    CONSTRAINT chk_seguro_apolice_valores CHECK (capital > 0 AND premio_liquido > 0 AND iof >= 0 AND premio_total = premio_liquido + iof)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS seguro_pagamento (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    apolice_id        BIGINT UNSIGNED NOT NULL,
    competencia       DATE NOT NULL,                          -- o mês que essa mensalidade cobre
    valor             DECIMAL(15,2) NOT NULL,
    transacao_id      BIGINT UNSIGNED NOT NULL,
    status            ENUM('PAGO','ESTORNADO') NOT NULL DEFAULT 'PAGO',
    criado_em         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_seguro_pagamento_mes (apolice_id, competencia),
    CONSTRAINT fk_seguro_pagamento_apolice FOREIGN KEY (apolice_id) REFERENCES seguro_apolice (id),
    CONSTRAINT fk_seguro_pagamento_transacao FOREIGN KEY (transacao_id) REFERENCES transacao (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS seguro_sinistro (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    numero              CHAR(20) NOT NULL,                    -- SIN-AAAAMMDD-XXXXXX
    apolice_id          BIGINT UNSIGNED NOT NULL,
    evento              VARCHAR(30) NOT NULL,                 -- conferido pelas regras de cada produto
    data_ocorrencia     DATE NOT NULL,
    descricao_cifrada   VARCHAR(1200) NOT NULL,               -- relato da pessoa, cifrado
    valor_estimado      DECIMAL(15,2) NULL,
    valor_indenizado    DECIMAL(15,2) NULL,
    status              ENUM('EM_ANALISE','APROVADO','NEGADO','PAGO') NOT NULL DEFAULT 'EM_ANALISE',
    transacao_id        BIGINT UNSIGNED NULL,                 -- crédito da indenização
    criado_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_seguro_sinistro_numero (numero),
    KEY idx_seguro_sinistro_apolice (apolice_id, status),
    CONSTRAINT fk_seguro_sinistro_apolice FOREIGN KEY (apolice_id) REFERENCES seguro_apolice (id),
    CONSTRAINT fk_seguro_sinistro_transacao FOREIGN KEY (transacao_id) REFERENCES transacao (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Movimentações novas no extrato: mensalidade, devolução (arrependimento) e indenização.
ALTER TABLE transacao
    MODIFY tipo ENUM('DEPOSITO','SAQUE','PIX_ENVIADO','PIX_RECEBIDO','TED','DOC','TRANSFERENCIA','PAGAMENTO',
                     'ESTORNO','TARIFA','RENDIMENTO',
                     'COBRANCA_PAGA','COBRANCA_RECEBIDA','EMPRESTIMO_CREDITO','EMPRESTIMO_PARCELA',
                     'EMPRESTIMO_QUITACAO','EMPRESTIMO_DEVOLUCAO',
                     'SEGURO_PREMIO','SEGURO_ESTORNO','SEGURO_INDENIZACAO') NOT NULL;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.seguro_apolice   TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.seguro_pagamento TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.seguro_sinistro  TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;
