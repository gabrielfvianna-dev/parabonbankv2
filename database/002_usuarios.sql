-- ============================================================
-- PARABON BANK - MIGRAÇÃO 002: USUÁRIOS COM PRIVILÉGIO MÍNIMO
-- Executar como administrador (root). Pode ser executado de novo:
-- recria o que faltar e redefine as senhas.
-- O script aplicar_seguranca.ps1 troca as senhas automaticamente e grava no .env.
-- ============================================================

USE sistema_bancario;

-- ------------------------------------------------------------
-- Usuários com privilégios mínimos
-- Troque as duas senhas abaixo antes de executar e coloque a mesma senha
-- no .env do serviço correspondente (DB_USER / DB_PASSWORD).
-- ------------------------------------------------------------

-- Serviço de autenticação (backend/autenticacao).
CREATE USER IF NOT EXISTS 'parabon_auth'@'localhost' IDENTIFIED BY 'TROQUE_SENHA_AUTH';
ALTER USER 'parabon_auth'@'localhost' IDENTIFIED BY 'TROQUE_SENHA_AUTH';

GRANT SELECT, INSERT, UPDATE ON sistema_bancario.cliente        TO 'parabon_auth'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.usuario_acesso TO 'parabon_auth'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.sessao         TO 'parabon_auth'@'localhost';
GRANT SELECT, INSERT         ON sistema_bancario.conta          TO 'parabon_auth'@'localhost';
GRANT SELECT, INSERT         ON sistema_bancario.titularidade   TO 'parabon_auth'@'localhost';
GRANT SELECT                 ON sistema_bancario.agencia        TO 'parabon_auth'@'localhost';
GRANT SELECT                 ON sistema_bancario.banco          TO 'parabon_auth'@'localhost';
-- Auditoria: só inserir. Ninguém da aplicação altera ou apaga o histórico.
GRANT INSERT                 ON sistema_bancario.auditoria      TO 'parabon_auth'@'localhost';

-- Módulos de clientes, contas e Pix (backend/src).
CREATE USER IF NOT EXISTS 'parabon_api'@'localhost' IDENTIFIED BY 'TROQUE_SENHA_API';
ALTER USER 'parabon_api'@'localhost' IDENTIFIED BY 'TROQUE_SENHA_API';

GRANT SELECT                 ON sistema_bancario.cliente        TO 'parabon_api'@'localhost';
GRANT SELECT, UPDATE         ON sistema_bancario.conta          TO 'parabon_api'@'localhost';
GRANT SELECT                 ON sistema_bancario.titularidade   TO 'parabon_api'@'localhost';
GRANT SELECT                 ON sistema_bancario.agencia        TO 'parabon_api'@'localhost';
GRANT SELECT                 ON sistema_bancario.banco          TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT         ON sistema_bancario.transacao      TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.chave_pix      TO 'parabon_api'@'localhost';
GRANT SELECT, INSERT, UPDATE ON sistema_bancario.pix            TO 'parabon_api'@'localhost';
GRANT INSERT                 ON sistema_bancario.auditoria      TO 'parabon_api'@'localhost';

FLUSH PRIVILEGES;

