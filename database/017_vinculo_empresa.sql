-- ============================================================
-- PARABON BANK - migração 017: conta CNPJ acoplada à conta CPF do dono (somente leitura).
--
-- vinculo_empresa  a EMPRESA (conta CNPJ) convida o dono pelo CPF; o DONO (conta CPF) aceita.
--                  Ativo: o dono VÊ a empresa (saldo, movimentações, fatura) e GERA RELATÓRIOS
--                  (extrato em PDF e planilha), mas não faz nenhuma operação (Pix, pagar, cartões...).
--                  O CPF do convite fica só como índice cego (HMAC), igual ao cadastro de clientes.
--                  Qualquer um dos lados pode encerrar. Nada é apagado: o histórico fica.
-- ============================================================

CREATE TABLE IF NOT EXISTS vinculo_empresa (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    empresa_cliente_id  BIGINT UNSIGNED NOT NULL,             -- conta CNPJ
    dono_cpf_hash       CHAR(64) NOT NULL,                    -- quem foi convidado (índice cego do CPF)
    dono_cpf_mascara    CHAR(14) NOT NULL,                    -- ***.982.247-** (para a empresa reconhecer o convite)
    dono_cliente_id     BIGINT UNSIGNED NULL,                 -- preenchido quando o dono aceita
    permissao           ENUM('LEITURA') NOT NULL DEFAULT 'LEITURA',
    status              ENUM('PENDENTE','ATIVO','RECUSADO','ENCERRADO') NOT NULL DEFAULT 'PENDENTE',
    criado_em           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    respondido_em       DATETIME NULL,
    encerrado_em        DATETIME NULL,
    encerrado_por       ENUM('EMPRESA','DONO') NULL,
    atualizado_em       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_vinculo_empresa (empresa_cliente_id, status),
    KEY idx_vinculo_dono_cpf (dono_cpf_hash, status),
    KEY idx_vinculo_dono (dono_cliente_id, status),
    CONSTRAINT fk_vinculo_empresa FOREIGN KEY (empresa_cliente_id) REFERENCES cliente (id),
    CONSTRAINT fk_vinculo_dono FOREIGN KEY (dono_cliente_id) REFERENCES cliente (id),
    CONSTRAINT chk_vinculo_ativo CHECK (status <> 'ATIVO' OR dono_cliente_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.vinculo_empresa TO 'parabon_api'@'localhost';
FLUSH PRIVILEGES;
