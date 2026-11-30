-- ============================================================
-- PARABON BANK - migração 011: tabela dos cartões do app (cartao_emitido).
--
-- Por que existe: o banco já tinha uma tabela "cartao" do esquema original (com produto, fatura,
-- número mascarado em texto aberto e cartões de exemplo). A 010 usava o mesmo nome, então o
-- CREATE TABLE IF NOT EXISTS não criou nada e a permissão foi parar na tabela antiga.
-- Aqui: a tabela antiga fica INTACTA (ninguém apaga dados), os cartões novos vão para cartao_emitido
-- e o app perde o acesso à tabela antiga, que ele não usa (menor permissão possível).
--
-- Tipos:
--   VIRTUAL      cartão virtual comum, vale até a validade impressa (5 anos).
--   VIRTUAL_24H  cartão virtual temporário: deixa de funcionar 24 horas depois de criado.
--   CORPORATIVO  só a conta da empresa (CNPJ) cadastra, para um funcionário (nome + CPF).
--
-- Segurança:
--   - Número, validade, nome impresso e dados do funcionário ficam cifrados (AES-256-GCM).
--   - Só os 4 últimos números ficam abertos (norma PCI). numero_indice (HMAC) impede número repetido.
--   - O CVV não é guardado: a criptografia calcula (HMAC do número + validade) quando a pessoa pede.
--   - O limite gravado é o que a pessoa escolheu; o servidor sempre corta pelo limite que o banco calcula.
--   - O app pode criar e alterar, mas nunca apagar (cancelar é mudar o status).
-- ============================================================

CREATE TABLE IF NOT EXISTS cartao_emitido (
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
    UNIQUE KEY uq_cartao_emitido_numero (numero_indice),
    KEY idx_cartao_emitido_cliente (cliente_id, status),
    CONSTRAINT fk_cartao_emitido_conta FOREIGN KEY (conta_id) REFERENCES conta (id),
    CONSTRAINT fk_cartao_emitido_cliente FOREIGN KEY (cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_cartao_emitido_limite CHECK (limite >= 0),
    CONSTRAINT chk_cartao_emitido_24h CHECK (tipo <> 'VIRTUAL_24H' OR expira_em IS NOT NULL),
    CONSTRAINT chk_cartao_emitido_corporativo CHECK (tipo <> 'CORPORATIVO' OR (titular_nome_cifrado IS NOT NULL AND titular_cpf_cifrado IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cartao_emitido TO 'parabon_api'@'localhost';

-- A 010 deu ao app acesso à tabela antiga por engano: tira de volta.
REVOKE SELECT, INSERT, UPDATE ON sistema_bancario.cartao FROM 'parabon_api'@'localhost';

FLUSH PRIVILEGES;
