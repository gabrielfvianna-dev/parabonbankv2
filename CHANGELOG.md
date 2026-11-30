# Histórico de alterações

Todas as alterações relevantes do projeto são registradas neste arquivo.

O formato segue o [Keep a Changelog 1.1.0](https://keepachangelog.com/pt-BR/1.1.0/), e o projeto adota o [Versionamento Semântico 2.0.0](https://semver.org/lang/pt-BR/).

## [2.0.1] - 2026-11-30

### Removido

- `auditoria-backend.txt` e `auditoria-projeto.txt`, cópias do código do backend 1.0.0 que não existe mais.
- `backend/ARQUITETURA.md` e `backend/MELHORIAS NA ARQUITETURA.md`, substituídos por `docs/ARQUITETURA.md`, `docs/API.md` e `docs/SEGURANCA.md`.
- `frontend/README.md`, texto padrão do Expo, substituído pelo `README.md` da raiz.
- `database/.gitkeep`, desnecessário.

### Alterado

- `backend/FLUXO DE AUTENTICACAO.md` passa a ser `docs/FLUXO_DE_AUTENTICACAO.md`, com a etapa da autenticação em duas etapas.

## [2.0.0] - 2026-11-30

### Alterações incompatíveis

- **Autenticação reescrita:** o cadastro, o login, as sessões e as senhas deixaram de ficar nos módulos Node.js e passaram ao serviço Python `backend/autenticacao`. Foram removidos:
  - `backend/src/rotas/auth.js`;
  - `backend/src/seguranca/criptografia.js`;
  - `backend/src/servicos/tentativas.js`;
  - `backend/src/validacoes.js`.
- **Senhas:** passaram a usar Argon2id no lugar de bcrypt. Os hashes antigos são migrados no próximo login.
- **Sessões:** passaram a usar JWT EdDSA com access token de 15 minutos e refresh token rotativo, no lugar do token de sessão anterior.
- **Porta pública:** passou a ser o gateway (`:3000`). Os módulos Node.js escutam somente em `127.0.0.1:3001` e exigem a chave do gateway.
- **Banco de dados:** é obrigatório aplicar as migrações 001 a 019. Os dados sensíveis em texto puro foram removidos (migração 003).
- **Testes antigos removidos:** os testes Python do backend anterior (`backend/testes/*.py`) foram substituídos pelos testes de cada serviço.

### Adicionado

#### Infraestrutura e segurança

- **Serviço de criptografia** (`backend/criptografia`):
  - Argon2id;
  - AES-256-GCM com versão de chave;
  - índice cego HMAC-SHA256;
  - JWT EdDSA com rotação de chaves;
  - limites de lote e de tamanho de corpo.
- **Serviço de autenticação** (`backend/autenticacao`):
  - cadastro de conta pessoal e empresarial;
  - login por e-mail, CPF ou CNPJ;
  - bloqueio por tentativas inválidas;
  - recuperação de senha por e-mail;
  - concessão OAuth 2.0.
- **Gateway** (`backend/gateway`):
  - roteamento;
  - validação de sessão;
  - limites de corpo e de taxa por rota;
  - CORS;
  - cabeçalhos de segurança;
  - suporte a HTTPS.
- **Serviço de biometria** (`backend/biometria`):
  - modelos OpenCV YuNet e SFace com hash fixado;
  - prova de vida por giro da cabeça;
  - assinatura facial cifrada.
- **Banco de dados:** usuários com privilégio mínimo (`parabon_auth` e `parabon_api`) e auditoria protegida contra alteração.
- **Inicialização:** `iniciar.js` sobe todos os serviços e o Expo com um único comando (`npm start`).

#### Conta, Pix e boletos

- **Conta empresarial (CNPJ):** razão social e nome fantasia.
- **Boletos:**
  - emissão (Cobrar);
  - consulta pela linha digitável;
  - pagamento, recusa e cancelamento;
  - documento em PDF.
- **Tela Conta:**
  - abas "Para usar" e "Usado";
  - comparação mensal por categoria;
  - movimentações dos últimos 30 dias.
- **Extrato completo:**
  - filtros por período, tipo e etiqueta;
  - saldo por dia;
  - PDF com código de autenticação;
  - comprovante de cada movimentação.
- **Contexto e contestação das saídas:**
  - etiqueta e anotação em cada saída;
  - contestação com protocolo e acompanhamento.
- **Aproximar Pix.**

#### Crédito, cartões e fatura

- **Empréstimo pessoal e consignado:**
  - limite calculado pelo banco;
  - IOF e CET;
  - contrato em PDF;
  - quitação antecipada;
  - direito de arrependimento;
  - carnê de boletos;
  - antecipação de recebíveis.
- **Cartões virtual, virtual de 24 horas e corporativo:**
  - o limite é calculado pelo banco;
  - o cartão corporativo é cadastrado pela empresa e aparece para o funcionário pelo CPF;
  - bloqueio, desbloqueio e pagamento por aproximação, com animação.
- **Fatura do cartão de crédito:**
  - dia de vencimento configurável;
  - fechamento sete dias antes do vencimento;
  - compras parceladas em até 12 vezes;
  - pagamento mínimo de 15%, com piso de R$ 50;
  - juros rotativos com IOF, multa e mora, limitados conforme a Lei nº 14.690/2023.
- **Próximas faturas e antecipação:** visualização e pagamento antecipado das próximas faturas e antecipação de parcelas futuras.
- **Fatura na tela inicial:** substitui as "últimas movimentações".
- **Lembretes:** contas a pagar nos próximos dias, com antecedência configurável (padrão de 7 dias).

#### Seguros

- **Produtos:** vida, celular, cartão e Pix (golpe, roubo e coação) e empresa.
- **Serviços:**
  - simulação e contratação;
  - cobrança mensal;
  - apólice em PDF;
  - abertura de sinistro;
  - cancelamento.
- **Ilustrações:** de uso livre ([unDraw](https://undraw.co)).

#### Biometria, empresas e maquininha

- **Reconhecimento facial:**
  - entrar no aplicativo com o rosto;
  - usar o rosto no lugar da senha em todas as confirmações, com token `FACE.` de uso único;
  - Face Pay.
- **Conta CNPJ vinculada ao CPF do dono:** acesso somente de leitura, com visão geral, extrato, resumo mensal e relatórios em PDF.
- **Maquininha no celular:** cobrança presencial com código de 6 dígitos, paga com cartão Parabon por aproximação (sem senha até R$ 200), Pix ou Face Pay.

#### Perfil e configurações

- Tela aberta ao tocar no avatar da tela inicial.
- **Meus dados:** dados pessoais e alteração de e-mail e telefone, com confirmação de senha.
- **Minha conta:** dados bancários, com opção de compartilhar.
- **Segurança:**
  - troca de senha, que desconecta os outros aparelhos;
  - autenticação em duas etapas (TOTP, RFC 6238), que pode ser ativada e desativada, com 8 códigos de reserva;
  - aparelhos conectados, com IP mascarado e último uso, e opção de desconectar.
- **Privacidade:**
  - preferência de abrir o aplicativo com o saldo oculto;
  - termos de uso e informações sobre a LGPD.
- **Sobre o app:** versão do aplicativo, versão do SDK e situação do servidor.
- **Login:** passo adicional para o código de duas etapas ou o código de reserva.

#### Documentação

- `README.md` na raiz.
- `CHANGELOG.md`.
- `docs/ARQUITETURA.md`.
- `docs/API.md`.
- `docs/BANCO_DE_DADOS.md`.
- `docs/SEGURANCA.md`.
- `docs/CONTRIBUINDO.md`.

#### Testes

- 155 testes automatizados:

  | Componente | Testes |
  |---|---|
  | Módulos Node.js | 68 |
  | Criptografia | 35 |
  | Autenticação | 31 |
  | Gateway | 16 |
  | Biometria | 5 |

### Alterado

- **Ícones:** os emojis da interface foram substituídos por ícones Ionicons e MaterialCommunityIcons, de licença MIT.
- **Cartões:** a estrutura segue o modelo do Nubank (lista, detalhe e criação passo a passo), mantendo a identidade visual do Parabon Bank.
- **`frontend/services/api.js`:** renova a sessão automaticamente e expõe os erros campo a campo.
- **Versão:** a versão do projeto foi elevada para 2.0.0 em todos os `package.json` e no `app.json`.
- **`.gitignore`:** passa a ignorar os ambientes virtuais Python (`.venv`), `__pycache__`, `.pytest_cache` e `.vscode`.

### Removido

- Rotas e serviços de autenticação em JavaScript, substituídos pelo serviço Python.
- Testes Python do backend anterior e o script `backend/criar-banco-testes.js`.

### Segurança

- Todos os dados pessoais e financeiros sensíveis passam a ser gravados cifrados.
- Limites e saldos passam a ser calculados exclusivamente no servidor.
- A auditoria passa a registrar operações sensíveis, como a revelação de dados do cartão, a troca de senha e as alterações de 2FA.
- O arquivo `backend/.env`, que estava versionado na 1.0.0, foi removido do repositório. As credenciais que ele continha devem ser trocadas.

## [1.0.0] - 2026-11-25

### Adicionado

- Aplicativo Expo com cadastro, login, tela inicial e Pix.
- API Node.js com autenticação por e-mail ou CPF, sessões, contas, extrato e Pix.
- Detecção automática do endereço da API no Expo.

[2.0.1]: https://github.com/gabrielfvianna-dev/parabonbankv2/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/gabrielfvianna-dev/parabonbankv2/compare/ffd31fb...v2.0.0
[1.0.0]: https://github.com/gabrielfvianna-dev/parabonbankv2/tree/ffd31fb
