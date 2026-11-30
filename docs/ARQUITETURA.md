# Arquitetura

Este documento descreve os componentes do Parabon Bank, as responsabilidades de cada um e como as requisições fluem entre eles.

## 1. Visão geral

O sistema é dividido em serviços independentes, cada um com uma única responsabilidade. Somente o gateway fica exposto à rede. Os demais serviços escutam apenas em `127.0.0.1` e recusam chamadas sem a chave interna correspondente.

```
Aplicativo (Expo)
      │
      ▼
Gateway :3000 ───────────────────────────────────────────────┐
      │ /api/auth/*                                          │ /api/* (demais)
      ▼                                                      ▼
Autenticação :8002 ──► Criptografia :8001 ◄──────── Módulos :3001 ──► Biometria :8003
      │                                                      │
      └──────────────────────► MySQL :3306 ◄─────────────────┘
```

## 2. Serviços

| Serviço | Tecnologia | Pasta | Endereço | Responsabilidade |
|---|---|---|---|---|
| Gateway | Python, FastAPI | `backend/gateway` | `0.0.0.0:3000` | Porta pública, roteamento, limite de corpo e de taxa, CORS e cabeçalhos de segurança |
| Autenticação | Python, FastAPI | `backend/autenticacao` | `127.0.0.1:8002` | Cadastro, login, 2FA, sessões, recuperação e troca de senha, contato e aparelhos conectados |
| Criptografia | Python, FastAPI | `backend/criptografia` | `127.0.0.1:8001` | Argon2id, AES-256-GCM, índice cego HMAC, JWT EdDSA e geração de valores aleatórios |
| Biometria | Python, FastAPI, OpenCV | `backend/biometria` | `127.0.0.1:8003` | Detecção de rosto (YuNet), assinatura facial (SFace), prova de vida e comparação |
| Módulos | Node.js, Express 5 | `backend/src` | `127.0.0.1:3001` | Regras de negócio: contas, Pix, boletos, crédito, cartões, faturas, seguros, extrato, empresas e maquininha |
| Banco de dados | MySQL 8 | `database` | `127.0.0.1:3306` | Persistência, com usuários de privilégio mínimo |

## 3. Fluxo de uma requisição autenticada

1. O aplicativo envia `Authorization: Bearer <access token>` ao gateway.
2. O gateway aplica os limites de corpo e de taxa da rota.
3. Para rotas fora de `/api/auth`, o gateway valida a sessão em `POST /interno/sessao/validar` no serviço de autenticação.
4. Com a sessão válida, o gateway repassa a chamada aos módulos com os cabeçalhos abaixo. O token do cliente nunca chega aos módulos.

   | Cabeçalho | Conteúdo |
   |---|---|
   | `X-Chave-Gateway` | Chave que prova que a chamada veio do gateway |
   | `X-Cliente-Id` | Identificador do cliente |
   | `X-Usuario-Id` | Identificador do usuário de acesso |
   | `X-Sessao-Id` | Identificador da sessão |

5. Os módulos decifram dados sensíveis somente pelo serviço de criptografia, e somente para responder ao próprio titular.

## 4. Organização dos módulos Node.js

| Camada | Pasta | Função |
|---|---|---|
| Rotas | `src/rotas` | Recebem a requisição, validam o formato e chamam o serviço |
| Serviços | `src/servicos` | Regras de negócio e transações no banco |
| Regras puras | `src/credito`, `src/seguros`, `src/contestacao`, `src/utils` | Cálculos sem acesso a banco, cobertos por testes |
| Tarefas | `src/tarefas` | Rotinas periódicas: consignado, seguros e virada de fatura |
| Middlewares | `src/middlewares` | Exigência do gateway e tratamento de erros |

### Regras transversais

- Valores monetários são inteiros em centavos.
- Toda movimentação de dinheiro ocorre dentro de uma transação, com `SELECT ... FOR UPDATE` nas contas envolvidas.
- Limites de crédito e de cartão são sempre calculados pelo servidor. O cliente nunca define o próprio limite nem o próprio saldo.
- Rotas de desenvolvimento (`/api/dev`) só existem com `PERMITIR_DEPOSITO_TESTE=true`.

## 5. Aplicativo

| Pasta | Conteúdo |
|---|---|
| `frontend/app` | Telas, uma por arquivo, roteadas pelo Expo Router |
| `frontend/components` | Componentes reutilizáveis: ícones, cartões, folhas, captura facial e movimentações |
| `frontend/services/api.js` | Cliente HTTP com renovação automática da sessão |
| `frontend/utils` | Geração de PDFs e validação de documentos |
| `frontend/constants` | Cores e tema |

O endereço da API é detectado automaticamente a partir do host do Expo. Ele pode ser fixado com `EXPO_PUBLIC_API_URL`.

## 6. Inicialização

O arquivo `iniciar.js` sobe os serviços nesta ordem: criptografia, autenticação, biometria, módulos, gateway e Expo. Ele aguarda a rota de saúde de cada serviço antes de iniciar o próximo e encerra todos se algum deles cair.
