-- ============================================================
-- PARABON BANK - migração 012: o cartão corporativo aparece para o funcionário.
--
-- Como funciona:
--   - A empresa cadastra o cartão com nome e CPF do funcionário (isso já existia).
--   - titular_cpf_hash: índice cego (HMAC) do CPF do funcionário, o MESMO tipo de índice que o
--     cadastro de clientes usa (cliente.cpf_hash). Assim o banco acha "este cartão é desta pessoa"
--     sem guardar nem comparar CPF em texto aberto.
--   - O funcionário vê o cartão no app dele, ATIVA (ativado_em) e pode bloquear.
--   - bloqueado_por: quem bloqueou. Se foi a EMPRESA (DONO), o funcionário não consegue desbloquear.
-- O cartão continua sendo da empresa (cliente_id e conta_id da conta CNPJ).
-- ============================================================

ALTER TABLE cartao_emitido
    ADD COLUMN titular_cpf_hash CHAR(64) NULL AFTER titular_cpf_cifrado,
    ADD COLUMN bloqueado_por ENUM('DONO','TITULAR') NULL AFTER status,
    ADD COLUMN ativado_em DATETIME NULL AFTER bloqueado_por,
    ADD KEY idx_cartao_emitido_titular (titular_cpf_hash, status);

-- Cartões virtuais (não corporativos) já nascem ativos.
UPDATE cartao_emitido SET ativado_em = criado_em WHERE tipo <> 'CORPORATIVO' AND ativado_em IS NULL;
