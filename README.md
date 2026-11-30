# Parabon Bank

Aplicativo bancário digital desenvolvido como projeto integrador. Ele é composto por:

- um aplicativo móvel em React Native (Expo);
- um conjunto de serviços de backend em Python e Node.js;
- um banco de dados MySQL com dados sensíveis cifrados.

| Item | Valor |
|---|---|
| Versão | 2.0.1 |
| Aplicativo | Expo SDK 54 (React Native), executado no Expo Go |
| Backend | Python 3.11 (FastAPI) e Node.js 20 (Express 5) |
| Banco de dados | MySQL 8 |
| Licença | Uso acadêmico |

## Sumário

1. [Funcionalidades](#funcionalidades)
2. [Arquitetura](#arquitetura)
3. [Requisitos](#requisitos)
4. [Instalação](#instalação)
5. [Execução](#execução)
6. [Testes](#testes)
7. [Estrutura de pastas](#estrutura-de-pastas)
8. [Documentação](#documentação)
9. [Versionamento](#versionamento)

## Funcionalidades

### Conta e acesso

- **Cadastro:** conta pessoal (CPF) ou empresarial (CNPJ).
- **Login:** por e-mail, CPF ou CNPJ, com bloqueio após tentativas inválidas.
- **Autenticação em duas etapas (TOTP):** opcional, com códigos de reserva.
- **Recuperação de senha:** por código enviado ao e-mail.
- **Biometria facial:** permite entrar no aplicativo e confirmar operações com o rosto, no lugar da senha.
- **Perfil e configurações:**
  - dados pessoais;
  - troca de senha;
  - autenticação em duas etapas;
  - aparelhos conectados;
  - privacidade;
  - versão do aplicativo.

### Movimentação

- **Pix:** cadastro de chaves, consulta de destinatário, envio e "aproximar Pix".
- **Boletos:** emissão (cobrar), consulta pela linha digitável, pagamento e recusa.
- **Conta:** abas "Para usar" e "Usado", movimentações dos últimos 30 dias e comprovantes em PDF.
- **Extrato:**
  - filtros por período, tipo e etiqueta;
  - saldo por dia;
  - exportação em PDF com código de autenticação.
- **Contexto e contestação:**
  - etiqueta e anotação em cada saída;
  - contestação com protocolo e acompanhamento da situação.

### Crédito e cartões

- **Empréstimo pessoal e consignado:**
  - limite calculado pelo banco;
  - CET, IOF e contrato;
  - quitação antecipada e direito de arrependimento;
  - carnê de boletos.
- **Cartões:**
  - cartão virtual, virtual de 24 horas e corporativo;
  - o cartão corporativo aparece para o funcionário pelo CPF;
  - o limite é calculado pelo banco e nunca é escolhido pelo cliente;
  - bloqueio, desbloqueio e pagamento por aproximação.
- **Fatura:**
  - fechamento sete dias antes do vencimento;
  - compras parceladas em até 12 vezes;
  - pagamento mínimo, juros rotativos e IOF;
  - visualização das próximas faturas e antecipação de parcelas.
- **Lembretes:** contas que vencem nos próximos dias (por padrão, 7).

### Proteção e empresas

- **Seguros:** vida, celular, cartão e Pix (golpe, roubo e coação) e empresa. Inclui apólice em PDF e abertura de sinistro.
- **Conta CNPJ vinculada ao CPF do dono:** acesso somente de leitura, com visão geral, extrato e relatórios.
- **Maquininha no celular:** cobrança presencial paga com cartão Parabon por aproximação, Pix ou Face Pay.

## Arquitetura

```
Aplicativo (Expo)
      │  HTTPS / HTTP em desenvolvimento
      ▼
Gateway :3000 (Python) ── limites de corpo e de taxa, CORS, cabeçalhos de segurança
      ├──► /api/auth/*  ─► Autenticação :8002 (Python) ─► Criptografia :8001 (Python)
      └──► /api/*       ─► Módulos :3001 (Node.js) ──────► Criptografia :8001
                                     │                └──► Biometria :8003 (Python)
                                     ▼
                                  MySQL :3306
```

Os detalhes estão em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## Requisitos

| Ferramenta | Versão mínima |
|---|---|
| Node.js | 20 |
| Python | 3.11 |
| MySQL | 8.0 |
| Expo Go (celular) | Compatível com o SDK 54 |

## Instalação

1. Instale as dependências do Node.js:

   ```powershell
   npm install
   cd backend;  npm install;  cd ..
   cd frontend; npm install;  cd ..
   ```

2. Crie o ambiente de cada serviço Python. Repita para `criptografia`, `autenticacao`, `biometria` e `gateway`:

   ```powershell
   cd backend\criptografia
   python -m venv .venv
   .venv\Scripts\python -m pip install -r requirements.txt
   ```

3. Copie cada `.env.example` para `.env` e preencha os valores. Não versione o arquivo `.env`.

4. Gere as chaves do serviço de criptografia:

   ```powershell
   cd backend\criptografia
   .venv\Scripts\python -m app.gerar_chave_jwt
   .venv\Scripts\python -m app.gerar_chaves_dados
   ```

5. Aplique as migrações do banco em ordem. Veja [docs/BANCO_DE_DADOS.md](docs/BANCO_DE_DADOS.md).

## Execução

Na raiz do projeto:

| Comando | Efeito |
|---|---|
| `npm start` | Sobe todos os serviços do backend e o Expo |
| `npm run backend` | Sobe somente o backend |
| `npm run verificar` | Sobe o backend, confere a saúde de cada serviço e encerra |

Se um serviço cair, todos são encerrados juntos. Os registros ficam em `logs/` e não são versionados.

## Testes

| Componente | Comando | Testes |
|---|---|---|
| Módulos (Node.js) | `cd backend; npm test` | 68 |
| Criptografia | `cd backend\criptografia; .venv\Scripts\python -m pytest testes` | 35 |
| Autenticação | `cd backend\autenticacao; .venv\Scripts\python -m pytest testes` | 31 |
| Gateway | `cd backend\gateway; .venv\Scripts\python -m pytest testes` | 16 |
| Biometria | `cd backend\biometria; $env:PYTHONPATH='.'; .venv\Scripts\python -m unittest testes/test_rosto.py` | 5 |

Total: 155 testes automatizados, todos passando na versão 2.0.0.

## Estrutura de pastas

```
parabonbank/
├── backend/
│   ├── autenticacao/   serviço de autenticação (Python)
│   ├── biometria/      serviço de reconhecimento facial (Python)
│   ├── criptografia/   serviço de criptografia (Python)
│   ├── gateway/        porta pública da API (Python)
│   ├── src/            módulos de negócio (Node.js)
│   └── testes/         testes dos módulos
├── database/           migrações SQL e scripts de aplicação
├── docs/               documentação técnica
├── frontend/           aplicativo Expo
├── iniciar.js          inicializador de todos os serviços
└── CHANGELOG.md        histórico de versões
```

## Documentação

| Documento | Conteúdo |
|---|---|
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | Serviços, portas, fluxo das requisições e responsabilidades |
| [docs/API.md](docs/API.md) | Referência de todas as rotas públicas e internas |
| [docs/BANCO_DE_DADOS.md](docs/BANCO_DE_DADOS.md) | Migrações 001 a 019 e como aplicá-las |
| [docs/FLUXO_DE_AUTENTICACAO.md](docs/FLUXO_DE_AUTENTICACAO.md) | Etapas do login e bloqueio de ataques |
| [docs/SEGURANCA.md](docs/SEGURANCA.md) | Criptografia, sessões, 2FA, biometria e LGPD |
| [docs/CONTRIBUINDO.md](docs/CONTRIBUINDO.md) | Padrão de commits, branches e versionamento |
| [CHANGELOG.md](CHANGELOG.md) | Histórico de alterações por versão |

## Versionamento

O projeto segue o [Versionamento Semântico 2.0.0](https://semver.org/lang/pt-BR/). O histórico de alterações segue o formato [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
