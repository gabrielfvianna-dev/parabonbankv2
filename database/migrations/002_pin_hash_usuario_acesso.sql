-- Adiciona armazenamento seguro do PIN do usuário.
-- NULL preserva os usuários cadastrados antes desta migration.
ALTER TABLE usuario_acesso
ADD COLUMN pin_hash VARCHAR(255) NULL
AFTER senha_hash;