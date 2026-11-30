-- ATENÇÃO: substituída pela 011. O banco já tinha uma tabela "cartao" antiga com outro formato;
-- os cartões do app ficam em cartao_emitido (database/011_cartao_emitido.sql).
-- ============================================================
-- PARABON BANK - migração 010: cartões.
--
-- Três tipos:
--   VIRTUAL      cartão virtual comum, vale até a validade impressa (5 anos).
--   VIRTUAL_24H  cartão virtual de uso único no dia: deixa de funcionar 24 horas depois de criado.
--   CORPORATIVO  só a conta da empresa (CNPJ) cadastra, para um funcionário (nome + CPF).
--                O cartão é da empresa: fica preso à conta CNPJ, não à pessoa.
--
-- Segurança:
--   - Número do cartão, validade, nome impresso e dados do funcionário ficam cifrados (AES-256-GCM).
--   - Só os 4 últimos números ficam abertos (para mostrar "•••• 1234"), como manda a norma PCI.
--   - numero_indice (HMAC) impede número repetido sem precisar guardar o número aberto.
--   - O CVV não é guardado: é calculado pela criptografia (HMAC do número + validade) quando a pessoa pede para ver.
--   - O limite do cartão é só um teto de gasto: nunca passa do máximo que o banco define (regra no backend).
-- ============================================================

CREATE TABLE IF NOT EXISTS cartao (
    id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    conta_id                BIGINT UNSIGNED NOT NULL,          -- conta que paga as compras do cartão
    cliente_id              BIGINT UNSIGNED NOT NULL,          -- dono do cartão (no corporativo, a empresa)
    tipo                    ENUM('VIRTUAL','VIRTUAL_24H','CORPORATIVO') NOT NULL,
    numero_cifrado          VARCHAR(255) NOT NULL,
    numero_indice           CHAR(64) NOT NULL,
    final                   CHAR(4) NOT NULL,
    validade_cifrada        VARCHAR(255) NOT NULL,             -- MM/AA
    nome_impresso_cifrado   VARCHAR(255) NOT NULL,
    titular_nome_cifrado    VARCHAR(255) NULL,                 -- funcionário (só corporativo)
    titular_cpf_cifrado     VARCHAR(255) NULL,                 -- funcionário (só corporativo)
    limite                  DECIMAL(15,2) NOT NULL,
    aproximacao             TINYINT(1) NOT NULL DEFAULT 1,     -- pagar por aproximação ligado/desligado
    status                  ENUM('ATIVO','BLOQUEADO','CADASTRADO','CANCELADO') NOT NULL DEFAULT 'ATIVO',
    expira_em               DATETIME NULL,                     -- só no VIRTUAL_24H
    criado_em               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cartao_numero (numero_indice),
    KEY idx_cartao_cliente (cliente_id, status),
    CONSTRAINT fk_cartao_conta FOREIGN KEY (conta_id) REFERENCES conta (id),
    CONSTRAINT fk_cartao_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_cartao_limite CHECK (limite >= 0),
    CONSTRAINT chk_cartao_24h CHECK (tipo <> 'VIRTUAL_24H' OR expira_em IS NOT NULL),
    CONSTRAINT chk_cartao_corporativo CHECK (tipo <> 'CORPORATIVO' OR (titular_nome_cifrado IS NOT NULL AND titular_cpf_cifrado IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A aplicação cria e altera cartões, mas nunca apaga (cancelar é mudar o status).
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cartao TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;
