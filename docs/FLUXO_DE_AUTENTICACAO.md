# Fluxo de Autenticação

## Fluxo de login

| Etapa | Responsável | Ação | Caminho |
|---|---|---|---|
| 1 | FRONTEND | Coleta e envia os dados | frontend/app/login.js → frontend/services/api.js → POST :3000/api/auth/login |
| 2 | API | Recebe a requisição | backend/gateway/app/main.py → backend/autenticacao/app/main.py |
| 3 | VALIDAÇÃO | Verifica formato e integridade dos dados | backend/autenticacao/app/validacoes.py |
| 4 | BANCO DE DADOS | Consulta o usuário | backend/autenticacao/app/repositorio.py → tabelas cliente e usuario_acesso |
| 5 | CRIPTOGRAFIA/HASH | Verifica a senha comparando com o hash armazenado | backend/autenticacao/app/cripto.py → backend/criptografia/app/servicos/senha.py |
| 5.1 | AUTENTICAÇÃO EM DUAS ETAPAS | Se a conta tem 2FA ativa, devolve um desafio (`twoFactorRequired`, `challenge`) e só continua após o código do app autenticador ou um código de reserva em POST /api/auth/login/2fa | backend/autenticacao/app/seguranca_conta.py → backend/autenticacao/app/totp.py |
| 6 | API | Gera os tokens de autenticação (JWT access + refresh) | backend/autenticacao/app/servicos.py → backend/criptografia/app/servicos/jwt.py |
| 7 | BANCO DE DADOS | Armazena o refresh token (somente o hash do jti) | backend/autenticacao/app/repositorio.py → tabela sessao (coluna token_hash) |
| 8 | FRONTEND | Recebe a resposta e mantém a sessão | frontend/app/login.js → frontend/services/api.js (expo-secure-store; renova sozinho com /api/auth/refresh) |

Cada linha de `sessao` representa uma sessão; `token_hash` guarda o hash do refresh token atual e é trocado a cada renovação.

Senhas antigas em bcrypt continuam funcionando. No primeiro login correto, o serviço de criptografia devolve o novo hash Argon2id e a autenticação grava na mesma coluna `senha_hash`.

## Bloqueio de ataques

| Ataque | Bloqueio | Caminho |
|---|---|---|
| 1. Brute Force | 20 logins/cadastros por IP a cada 15 min; conta bloqueada por 15 min após 5 senhas erradas | backend/gateway/app/limites.py; backend/autenticacao/app/servicos.py |
| 2. SQL Injection | Consultas parametrizadas, SQL em um único arquivo, coluna de busca escolhida pelo servidor | backend/autenticacao/app/repositorio.py |
| 3. API Spoofing | Autenticação e criptografia só aceitam 127.0.0.1 e chave interna (comparação em tempo constante); o gateway descarta cabeçalhos forjados (X-Cliente-Id, chaves) | backend/gateway/app/main.py; backend/autenticacao/app/main.py; backend/criptografia/app/seguranca/chave_interna.py |
| 4. Broken Authentication | Argon2id; 2FA TOTP opcional com antirrepetição e códigos de reserva; mensagem genérica; hash falso com o mesmo custo para usuário inexistente; JWT com algoritmo fixo (bloqueia `alg: none` e troca para HS256), `iss`, `aud`, `typ` e `exp` obrigatórios; logout invalida o token | backend/criptografia/app/servicos/senha.py; backend/autenticacao/app/servicos.py |
| 5. BOLA / IDOR | A identidade enviada aos módulos vem da sessão conferida, nunca do app | backend/gateway/app/main.py |
| 6. Token Hijacking | Access JWT de 15 min; refresh trocado a cada uso e reuso derruba a sessão; banco guarda só hashes; o token não passa do gateway para os módulos; revogação imediata no logout | backend/criptografia/app/servicos/jwt.py; backend/autenticacao/app/servicos.py; backend/gateway/app/main.py |
| 7. Replay Attack | HTTPS impede a captura; refresh token de uso único; Pix exige confirmação de senha; cabeçalho Idempotency-Key repassado aos módulos | backend/autenticacao/app/servicos.py; POST /interno/senha/confirmar |
| 8. Man-in-the-Middle | HTTPS no gateway (GATEWAY_TLS_CERT/GATEWAY_TLS_CHAVE) com HSTS; serviços internos só em 127.0.0.1 | backend/gateway/app/config.py |
| 9. Credential Stuffing | Limite por IP, bloqueio por conta, mensagem genérica, auditoria de falhas | backend/gateway/app/limites.py; backend/autenticacao/app/servicos.py |
| 10. DDoS | 300 requisições/min por IP, corpo máximo de 10 KB, timeouts, máximo de 4 hashes simultâneos | backend/gateway/app/main.py; backend/criptografia/app/rotas/senha.py |
| 11. Path Traversal | Gateway recusa caminhos com `..`, `\`, `//` ou fora de /api/; nenhum serviço lê arquivos da requisição | backend/gateway/app/main.py |
| 12. SSRF | Endereços dos serviços fixos no .env; nenhuma URL vem do usuário; rotas /interno não são públicas | backend/gateway/app/config.py |
