# Arquitetura do Backend

## Serviços

| Serviço | Linguagem | Pasta | Porta | Quem pode chamar |
|---|---|---|---|---|
| Gateway | Python | backend/gateway | 3000 (pública) | App (frontend) |
| Autenticação (filho) | Python | backend/autenticacao | 127.0.0.1:8002 | Gateway e módulos, com chave interna |
| Criptografia (pai) | Python | backend/criptografia | 127.0.0.1:8001 | Autenticação e módulos, com chave interna |
| Módulos (clientes, contas, Pix) | JavaScript | backend/src | 127.0.0.1:3001 | Somente o gateway, com chave do gateway |
| Banco de dados | MySQL | database | 3306 | Autenticação e módulos |

```
App ──► Gateway :3000 ──► /api/auth/*  ──► Autenticação :8002 ──► Criptografia :8001
                     └──► /api/* (demais) ─► valida sessão na Autenticação ─► Módulos :3001
```

A autenticação não implementa criptografia: toda senha e todo token passam pelo serviço de criptografia. Nenhum código JavaScript faz autenticação ou criptografia.

## Rotas do app

Todas as chamadas do app já apontam para a porta 3000, que agora é o gateway. A única mudança no front foi em `frontend/services/api.js`: guardar o refresh token e renovar a sessão sozinho quando o access token vence.

| Função | Rota | Arquivo do front | Destino | Pasta |
|---|---|---|---|---|
| Cadastro | POST /api/auth/cadastro | frontend/app/cadastro.js | Autenticação | backend/autenticacao |
| Login | POST /api/auth/login | frontend/app/login.js | Autenticação | backend/autenticacao |
| Renovar sessão | POST /api/auth/refresh | frontend/services/api.js | Autenticação | backend/autenticacao |
| Token OAuth2 (password e refresh_token) | POST /api/auth/token | (para outros clientes) | Autenticação | backend/autenticacao |
| Logout | POST /api/auth/logout | (não usado pelo app) | Autenticação | backend/autenticacao |
| Esqueci a senha: pedir código por e-mail | POST /api/auth/senha/esqueci | frontend/app/esqueci-senha.js | Autenticação | backend/autenticacao/app/recuperacao.py |
| Esqueci a senha: código e senha nova | POST /api/auth/senha/redefinir | frontend/app/esqueci-senha.js | Autenticação | backend/autenticacao/app/recuperacao.py |
| Dados do cliente logado | GET /api/clientes/me | frontend/app/dashboard.js | Módulos | backend/src |
| Extrato | GET /api/contas/:id/extrato | frontend/app/dashboard.js | Módulos | backend/src |
| Listar chaves Pix | GET /api/pix/chaves | frontend/app/pix.js | Módulos | backend/src |
| Cadastrar chave Pix | POST /api/pix/chaves | frontend/app/pix.js | Módulos | backend/src |
| Excluir chave Pix | DELETE /api/pix/chaves/:id | frontend/app/pix.js | Módulos | backend/src |
| Consultar destinatário | POST /api/pix/consultar-chave | frontend/app/pix.js | Módulos | backend/src |
| Enviar Pix | POST /api/pix/enviar | frontend/app/pix.js | Módulos | backend/src |
| Emitir boleto (Cobrar) | POST /api/boletos | frontend/app/cobrar.js | Módulos | backend/src/servicos/boletos.js |
| Boletos emitidos / no meu nome | GET /api/boletos?role=emitidos\|pagar | frontend/app/cobrar.js, pagar.js | Módulos | backend/src/servicos/boletos.js |
| Consultar boleto pela linha digitável | POST /api/boletos/consultar | frontend/app/pagar.js | Módulos | backend/src/servicos/boletos.js |
| Pagar boleto | POST /api/boletos/pagar | frontend/app/pagar.js | Módulos | backend/src/servicos/boletos.js |
| Recusar / cancelar boleto | POST /api/boletos/:id/recusar, /cancelar | frontend/app/pagar.js, cobrar.js | Módulos | backend/src/servicos/boletos.js |
| Limite de crédito (score, renda, tempo de casa) | GET /api/credito/limite | frontend/app/emprestimo.js | Módulos | backend/src/servicos/credito.js, src/credito/regras.js |
| Simular / contratar empréstimo | POST /api/credito/simular, /contratar | frontend/app/emprestimo.js | Módulos | backend/src/servicos/credito.js |
| Meus empréstimos / pagar parcela (pessoal) | GET /api/credito/emprestimos, POST /api/credito/parcelas/:id/pagar | frontend/app/emprestimo.js | Módulos | backend/src/servicos/credito.js |
| Débito automático do consignado (de hora em hora) | — | — | Módulos | backend/src/tarefas/consignado.js |
| Testes (só com PERMITIR_DEPOSITO_TESTE=true): depósito, salário, adiantar vencimento | POST /api/dev/depositar, /pagar-salario, /adiantar-vencimento | (não usado pelo app) | Módulos | backend/src/rotas/dev.js |
| Status | GET /api/health | — | Gateway | backend/gateway |

## Rotas internas

| Função | Rota | Serviço | Arquivo |
|---|---|---|---|
| Hash de senha (Argon2id) | POST /interno/senha/hash | Criptografia | backend/criptografia/app/rotas/senha.py |
| Verificar senha (devolve novo hash se precisar) | POST /interno/senha/verificar | Criptografia | backend/criptografia/app/rotas/senha.py |
| Gerar token e seu hash | POST /interno/token/gerar | Criptografia | backend/criptografia/app/rotas/token.py |
| Hash de um token | POST /interno/token/hash | Criptografia | backend/criptografia/app/rotas/token.py |
| Assinar JWT (EdDSA) | POST /interno/jwt/assinar | Criptografia | backend/criptografia/app/rotas/jwt.py |
| Verificar JWT | POST /interno/jwt/verificar | Criptografia | backend/criptografia/app/rotas/jwt.py |
| Validar sessão | POST /interno/sessao/validar | Autenticação | backend/autenticacao/app/main.py |
| Confirmar senha (Pix) | POST /interno/senha/confirmar | Autenticação | backend/autenticacao/app/main.py |
| Status | GET /interno/saude | Criptografia e Autenticação | app/main.py de cada um |

## Arquivos

| Função | Arquivo |
|---|---|
| Porta pública, roteamento, HTTPS, CORS, cabeçalhos de segurança | backend/gateway/app/main.py |
| Limite de requisições por IP | backend/gateway/app/limites.py |
| Configuração do gateway | backend/gateway/app/config.py |
| Rotas e proteção da autenticação | backend/autenticacao/app/main.py |
| Regras: cadastro, login, logout, sessão, confirmação de senha | backend/autenticacao/app/servicos.py |
| Validação dos dados | backend/autenticacao/app/validacoes.py |
| SQL (único arquivo com consultas) | backend/autenticacao/app/repositorio.py |
| Conexão e transações com o banco | backend/autenticacao/app/banco.py |
| Chamadas ao serviço de criptografia | backend/autenticacao/app/cripto.py |
| Formato das respostas para o app | backend/autenticacao/app/formatadores.py |
| Formato de erro | backend/autenticacao/app/erros.py |
| Hash e verificação de senha | backend/criptografia/app/servicos/senha.py |
| Geração e hash de token | backend/criptografia/app/servicos/token.py |
| Assinatura, verificação e rotação de chaves JWT | backend/criptografia/app/servicos/jwt.py |
| Gerar o par de chaves JWT | backend/criptografia/app/gerar_chave_jwt.py |
| Renovação automática da sessão no app | frontend/services/api.js |

## Tokens

| Token | Formato | Duração | Onde fica |
|---|---|---|---|
| Access token | JWT EdDSA (Ed25519), com `kid` | 15 minutos | App (SecureStore); enviado em toda requisição |
| Refresh token | JWT EdDSA, trocado a cada renovação | Até o fim da sessão (8 horas, sem prorrogação) | App (SecureStore); no banco fica só o hash do `jti` em `sessao.token_hash` |

- Revogação: todo access token é conferido contra a linha da sessão. Logout ou bloqueio derrubam o token na hora.
- Reuso: um refresh token já trocado, se usado de novo, encerra a sessão inteira e gera auditoria `REUSO_REFRESH_TOKEN`.
- Rotação de chave: mover a chave pública antiga para `JWT_CHAVES_ANTERIORES` e gerar outra. Tokens antigos continuam válidos até vencer.
| Chave interna da criptografia | backend/criptografia/app/seguranca/chave_interna.py |

## Banco de dados

| O que | Como fica guardado | Coluna |
|---|---|---|
| Senha | Hash Argon2id | usuario_acesso.senha_hash |
| Sessão (refresh token) | SHA-256 do jti | sessao.token_hash |
| CPF | AES-256-GCM + índice HMAC-SHA256 | cliente.cpf_cifrado, cliente.cpf_hash |
| E-mail | AES-256-GCM + índice HMAC-SHA256 | cliente.email_cifrado, cliente.email_hash |
| Telefone | AES-256-GCM | cliente.telefone_cifrado |
| Chave Pix | AES-256-GCM + índice HMAC-SHA256 | chave_pix.chave_cifrada, chave_pix.chave_hash |
| Chave de destino do Pix | AES-256-GCM | pix.chave_destino_cifrada |

O índice cego permite buscar e manter UNIQUE sem guardar o valor. As chaves ficam só no `.env` do serviço de criptografia: quem copiar o banco não consegue ler os dados.

Usuários do MySQL com privilégio mínimo: `parabon_auth` (autenticação) e `parabon_api` (módulos). Nenhum pode apagar registros nem alterar a auditoria.

Para buscar uma chave Pix, os módulos chamam `POST /interno/dados/indice` com o campo `chave_pix` e a chave normalizada: e-mail e aleatória em minúsculas, CPF só com dígitos, telefone como `+55DDDNUMERO`.

| Função | Rota interna (Criptografia) |
|---|---|
| Cifrar campos e gerar índice | POST /interno/dados/proteger |
| Decifrar campos | POST /interno/dados/abrir |
| Gerar índice para busca | POST /interno/dados/indice |

### Aplicar no banco existente (uma vez)

Na pasta do projeto, com o MySQL ligado:

```powershell
powershell -ExecutionPolicy Bypass -File databaseplicar_seguranca.ps1
```

O script pede a senha do root, faz backup em `database/backups`, executa `001_seguranca_estrutura.sql`, cria os usuários (`002_usuarios.sql`) com senhas aleatórias gravadas no `.env`, cifra os dados existentes (`python -m app.migrar_dados`) e por fim executa `003_remover_texto_puro.sql`. Pode ser executado de novo: pula o que já foi feito.

## Como os módulos JavaScript recebem o usuário

O gateway confere a sessão e envia ao módulo:

| Cabeçalho | Conteúdo |
|---|---|
| X-Chave-Gateway | Chave do gateway. O módulo recusa a requisição sem ela. |
| X-Cliente-Id | Id do cliente logado |
| X-Usuario-Id | Id do usuário de acesso |
| X-Sessao-Id | Id da sessão |

O token não chega aos módulos. Para confirmar a senha antes de um Pix, o módulo chama `POST /interno/senha/confirmar`.

## Como rodar

Na pasta `C:\projetos\parabonbank`, um comando sobe tudo (criptografia, autenticação, gateway e Expo):

- VS Code: abrir a pasta `C:\projetos\parabonbank` e apertar **F5**;
- ou no terminal: `npm start`.

Se o Expo fecha ou um serviço cai, todos são encerrados juntos. Os registros ficam em `logs/`.

| Comando | O que faz |
|---|---|
| `npm start` | Backend + Expo |
| `npm run backend` | Só o backend |
| `npm run verificar` | Sobe o backend, confere que respondeu e encerra |

Primeira instalação de cada serviço Python (já feita nesta máquina): `python -m venv .venv` e `.venv\Scripts\python -m pip install -r requirements.txt`. Na criptografia, gerar as chaves: `.venv\Scripts\python -m app.gerar_chave_jwt` e `.venv\Scripts\python -m app.gerar_chaves_dados`. Guarde uma cópia segura do `.env` da criptografia: sem ele, os dados cifrados não podem ser lidos.

Testes: `.venv\Scripts\python -m pip install -r requirements-dev.txt` e `.venv\Scripts\python -m pytest testes`.
