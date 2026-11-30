# Melhorias na Arquitetura

Atualização: autenticação e criptografia saíram do JavaScript e viraram serviços Python (backend/autenticacao e backend/criptografia). Este documento vale apenas para os módulos de clientes, contas e Pix. Ver ARQUITETURA.md.

## Princípio

Organização por módulo (assunto). Cada módulo tem as mesmas cinco camadas, sempre com o mesmo nome de arquivo.

| Camada | Arquivo | Responsabilidade |
|---|---|---|
| Rotas | `*.rotas.js` | Define URL, método e middlewares |
| Controller | `*.controller.js` | Lê a requisição e devolve a resposta |
| Serviço | `*.servico.js` | Regra de negócio |
| Repositório | `*.repositorio.js` | Único lugar com SQL |
| Validação | `*.validacao.js` | Confere os dados recebidos |

Fluxo: Rotas → Validação → Controller → Serviço → Repositório → Banco

## Estrutura de pastas

```
backend/
  package.json
  .env.example
  src/
    server.js
    app.js
    rotas.js
    config/
      ambiente.js
      banco.js
    compartilhado/
      middlewares/
        autenticacao.js
        erros.js
        limites.js
        validar.js
      seguranca/
        senha.js
        token.js
        identificadores.js
      utils/
        dinheiro.js
        datas.js
        erroApi.js
    modulos/
      health/
        health.rotas.js
        health.controller.js
      auth/
        auth.rotas.js
        auth.controller.js
        auth.servico.js
        auth.repositorio.js
        auth.validacao.js
      clientes/
        clientes.rotas.js
        clientes.controller.js
        clientes.servico.js
        clientes.repositorio.js
        clientes.formatador.js
      contas/
        contas.rotas.js
        contas.controller.js
        contas.servico.js
        contas.repositorio.js
        contas.validacao.js
        contas.formatador.js
      pix/
        pix.rotas.js
        pix.controller.js
        pix.servico.js
        pix.repositorio.js
        pix.validacao.js
        pix.formatador.js
      auditoria/
        auditoria.servico.js
        auditoria.repositorio.js
      dev/
        dev.rotas.js
        dev.controller.js
  testes/
    auth.test.js
    contas.test.js
    pix.test.js
```

## Função - Rota - Pasta

| Função | Rota | Pasta |
|---|---|---|
| Status da API e do banco | GET /api/health | src/modulos/health |
| Cadastro | POST /api/auth/cadastro | src/modulos/auth |
| Login | POST /api/auth/login | src/modulos/auth |
| Logout | POST /api/auth/logout | src/modulos/auth |
| Dados do cliente logado | GET /api/clientes/me | src/modulos/clientes |
| Listar contas | GET /api/contas | src/modulos/contas |
| Consultar uma conta | GET /api/contas/:id | src/modulos/contas |
| Extrato | GET /api/contas/:id/extrato | src/modulos/contas |
| Listar chaves Pix | GET /api/pix/chaves | src/modulos/pix |
| Cadastrar chave Pix | POST /api/pix/chaves | src/modulos/pix |
| Excluir chave Pix | DELETE /api/pix/chaves/:id | src/modulos/pix |
| Consultar destinatário | POST /api/pix/consultar-chave | src/modulos/pix |
| Enviar Pix | POST /api/pix/enviar | src/modulos/pix |
| Depósito de teste | POST /api/dev/contas/:id/deposito | src/modulos/dev |

## Funções internas - Pasta

| Função | Arquivo |
|---|---|
| Iniciar o servidor | src/server.js |
| Montar o app (middlewares globais) | src/app.js |
| Registrar todas as rotas em um só lugar | src/rotas.js |
| Ler variáveis de ambiente | src/config/ambiente.js |
| Conexão e transações com o banco | src/config/banco.js |
| Exigir login | src/compartilhado/middlewares/autenticacao.js |
| Tratar erros e rota inexistente | src/compartilhado/middlewares/erros.js |
| Limite de requisições | src/compartilhado/middlewares/limites.js |
| Aplicar validação de qualquer módulo | src/compartilhado/middlewares/validar.js |
| Hash e conferência de senha | src/compartilhado/seguranca/senha.js |
| Gerar e fazer hash do token de sessão | src/compartilhado/seguranca/token.js |
| UUID e EndToEndId | src/compartilhado/seguranca/identificadores.js |
| Cálculos em centavos | src/compartilhado/utils/dinheiro.js |
| Conversão de datas | src/compartilhado/utils/datas.js |
| Erro padrão da API | src/compartilhado/utils/erroApi.js |
| Contar senhas erradas e bloquear | src/modulos/auth/auth.servico.js |
| Registrar auditoria | src/modulos/auditoria |

## O que muda em relação à estrutura atual

| Antes | Depois | Motivo |
|---|---|---|
| Pastas por tipo (rotas, servicos, validacoes) | Pastas por módulo (auth, contas, pix) | Tudo de um assunto fica junto |
| SQL espalhado em rotas e serviços | SQL só em `*.repositorio.js` | Um único lugar para revisar consultas |
| Rota com regra de negócio | Rota só aponta para o controller | Arquivos menores e testáveis |
| `formatadores.js` único | `*.formatador.js` em cada módulo | Cada módulo cuida da sua resposta |
| `tentativas.js` separado | Dentro de `auth.servico.js` | Bloqueio de login é regra de autenticação |
| `config.js` e `db.js` soltos | Pasta `config/` | Configuração isolada |
| Rotas registradas no `app.js` | Arquivo `rotas.js` | `app.js` só com middlewares globais |
| Sem testes | Pasta `testes/` | Validar cada módulo |
