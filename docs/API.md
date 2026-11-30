# Referência da API

Todas as rotas públicas são acessadas pelo gateway na porta 3000.

- As rotas marcadas como **Pública** dispensam sessão.
- As demais exigem `Authorization: Bearer <access token>`.
- Os erros seguem o formato `{ "message": "...", "errors": { "campo": "..." } }`.

## 1. Autenticação (`backend/autenticacao`)

| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| POST | `/api/auth/cadastro` | Pública | Cria conta pessoal (CPF) ou empresarial (CNPJ) |
| POST | `/api/auth/login` | Pública | Login por e-mail, CPF ou CNPJ. Com 2FA ativa, devolve `twoFactorRequired` e `challenge` |
| POST | `/api/auth/login/2fa` | Pública | Segundo passo do login: `{ challenge, code }` |
| POST | `/api/auth/refresh` | Pública | Troca o refresh token por um novo par de tokens |
| POST | `/api/auth/token` | Pública | Concessão OAuth 2.0 (`password` e `refresh_token`). Recusa contas com 2FA |
| POST | `/api/auth/logout` | Sessão | Encerra a sessão atual |
| POST | `/api/auth/senha/esqueci` | Pública | Envia código de recuperação por e-mail |
| POST | `/api/auth/senha/redefinir` | Pública | Define nova senha com o código recebido |
| POST | `/api/auth/senha/trocar` | Sessão | `{ currentPassword, newPassword, confirmPassword }`. Encerra as outras sessões |
| GET | `/api/auth/2fa` | Sessão | Situação da autenticação em duas etapas |
| POST | `/api/auth/2fa/iniciar` | Sessão | `{ password }` → chave e link `otpauth://` |
| POST | `/api/auth/2fa/confirmar` | Sessão | `{ code }` → ativa e devolve 8 códigos de reserva |
| POST | `/api/auth/2fa/desativar` | Sessão | `{ password, code }` |
| POST | `/api/auth/2fa/codigos` | Sessão | `{ password, code }` → novos códigos de reserva |
| GET | `/api/auth/sessoes` | Sessão | Aparelhos conectados |
| POST | `/api/auth/sessoes/{id}/encerrar` | Sessão | Desconecta um aparelho |
| POST | `/api/auth/sessoes/encerrar-outras` | Sessão | Desconecta todos os aparelhos, exceto o atual |
| POST | `/api/auth/contato` | Sessão | `{ email, phone, password }` |

## 2. Módulos (`backend/src`)

### Clientes e contas

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/clientes/me` | Dados do cliente (decifrados) e contas com saldo |
| GET | `/api/contas` | Contas do cliente |
| GET | `/api/contas/:id` | Detalhe de uma conta |
| GET | `/api/contas/:id/extrato` | Movimentações de uma conta |

### Pix

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/pix/chaves` | Lista as chaves Pix |
| POST | `/api/pix/chaves` | Cadastra uma chave |
| DELETE | `/api/pix/chaves/:id` | Exclui uma chave |
| POST | `/api/pix/consultar-chave` | Consulta o destinatário |
| POST | `/api/pix/enviar` | Envia um Pix (exige senha ou token facial) |

### Boletos

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/boletos` | Emite um boleto |
| GET | `/api/boletos` | Lista os boletos emitidos ou a pagar (`?role=emitidos\|pagar`) |
| POST | `/api/boletos/consultar` | Consulta pela linha digitável |
| POST | `/api/boletos/documento` | Gera o PDF do boleto |
| POST | `/api/boletos/pagar` | Paga um boleto |
| POST | `/api/boletos/:id/recusar` | Recusa um boleto recebido |
| POST | `/api/boletos/:id/cancelar` | Cancela um boleto emitido |

### Crédito

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/credito/limite` | Limite calculado pelo banco |
| POST | `/api/credito/simular` | Simulação com CET e IOF |
| POST | `/api/credito/contratar` | Contratação |
| GET | `/api/credito/emprestimos` | Empréstimos do cliente |
| POST | `/api/credito/parcelas/:id/pagar` | Pagamento de parcela |
| GET | `/api/credito/emprestimos/:id/quitacao` | Valor de quitação antecipada |
| POST | `/api/credito/emprestimos/:id/quitar` | Quitação antecipada |
| POST | `/api/credito/emprestimos/:id/desistir` | Direito de arrependimento |
| POST | `/api/credito/emprestimos/:id/contrato` | PDF do contrato |

### Cartões

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/cartoes` | Cartões do cliente e cartões corporativos em que ele é titular |
| GET | `/api/cartoes/limite` | Limite disponível calculado pelo banco |
| POST | `/api/cartoes` | Cria cartão virtual, virtual 24h ou corporativo |
| POST | `/api/cartoes/:id/dados` | Revela número, validade e CVV (exige senha) |
| POST | `/api/cartoes/:id/ativar` | Ativa o cartão corporativo (titular) |
| POST | `/api/cartoes/:id/limite` | Ajusta o limite do cartão, somente pela empresa ou titular da conta, dentro do teto calculado |
| POST | `/api/cartoes/:id/bloquear` | Bloqueia |
| POST | `/api/cartoes/:id/desbloquear` | Desbloqueia |
| POST | `/api/cartoes/:id/aproximacao` | Liga ou desliga o pagamento por aproximação |
| POST | `/api/cartoes/:id/cancelar` | Cancela |

### Fatura e lembretes

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/faturas` | Resumo da fatura atual e das próximas |
| POST | `/api/faturas/vencimento` | Define o dia de vencimento |
| POST | `/api/faturas/compras/:id/antecipar` | Antecipa as parcelas futuras de uma compra |
| GET | `/api/faturas/:ref` | Detalhe da fatura (`AAAA-MM`) |
| POST | `/api/faturas/:ref/pagar` | Pagamento total, mínimo ou parcial |
| GET | `/api/lembretes` | Lembretes dos próximos dias (`?days=7`) |
| POST | `/api/lembretes/config` | Configura a antecedência |
| POST | `/api/lembretes` | Cria um lembrete manual |
| POST | `/api/lembretes/:id/concluir` | Marca o lembrete como concluído |
| POST | `/api/lembretes/:id/apagar` | Apaga o lembrete |

### Extrato e contestações

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/extrato` | Extrato com filtros e saldo por dia |
| GET | `/api/extrato/mes` | Resumo do mês por categoria |
| POST | `/api/extrato/documento` | PDF do extrato com código de autenticação |
| POST | `/api/extrato/:id/comprovante` | Comprovante de uma movimentação |
| POST | `/api/contestacoes/contexto` | Etiqueta e anotação de uma saída |
| GET | `/api/contestacoes/opcoes` | Motivos de contestação |
| GET | `/api/contestacoes` | Contestações do cliente |
| POST | `/api/contestacoes` | Abre uma contestação |
| GET | `/api/contestacoes/:id` | Detalhe e protocolo |
| POST | `/api/contestacoes/:id/cancelar` | Cancela a contestação |

### Seguros

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/seguros` | Produtos e apólices |
| POST | `/api/seguros/simular` | Simulação do prêmio |
| POST | `/api/seguros/contratar` | Contratação |
| GET | `/api/seguros/:id` | Detalhe da apólice |
| POST | `/api/seguros/:id/apolice` | PDF da apólice |
| POST | `/api/seguros/:id/sinistro` | Abertura de sinistro |
| POST | `/api/seguros/:id/cancelar` | Cancelamento |

### Biometria facial

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/biometria` | Situação do cadastro facial e do Face Pay |
| POST | `/api/biometria/cadastrar` | Cadastra o rosto (fotos com prova de vida e senha) |
| POST | `/api/biometria/verificar` | Confere o rosto e devolve um token `FACE.` de uso único |
| POST | `/api/biometria/lojas` | Liga ou desliga o Face Pay em lojas e define o limite |
| POST | `/api/biometria/apagar` | Apaga o cadastro facial |

### Empresas vinculadas

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/empresas` | Vínculos da conta |
| POST | `/api/empresas/convidar` | A empresa convida o dono pelo CPF |
| POST | `/api/empresas/vinculos/:id/aceitar` | O dono aceita |
| POST | `/api/empresas/vinculos/:id/recusar` | O dono recusa |
| POST | `/api/empresas/vinculos/:id/encerrar` | Qualquer uma das partes encerra |
| GET | `/api/empresas/:id/resumo` | Saldo e visão geral (somente leitura) |
| GET | `/api/empresas/:id/extrato` | Extrato da empresa |
| GET | `/api/empresas/:id/mes` | Resumo mensal da empresa |
| POST | `/api/empresas/:id/extrato/documento` | PDF do extrato da empresa |

### Maquininha

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/maquininha` | Cobranças recentes e total vendido no dia |
| POST | `/api/maquininha` | Cria uma cobrança presencial com código de 6 dígitos, válida por 10 minutos |
| GET | `/api/maquininha/:id` | Situação da cobrança |
| POST | `/api/maquininha/:id/cancelar` | Cancela a cobrança |
| POST | `/api/maquininha/:id/rosto` | Paga com Face Pay no aparelho do vendedor |
| GET | `/api/maquininha/codigo/:codigo` | Consulta a cobrança pelo código (pagador) |
| POST | `/api/maquininha/codigo/:codigo/cartao` | Paga com cartão Parabon por aproximação |
| POST | `/api/maquininha/codigo/:codigo/pix` | Paga com Pix |

### Desenvolvimento

Disponíveis somente com `PERMITIR_DEPOSITO_TESTE=true`. Não use em produção.

`POST /api/dev/depositar`, `/pagar-salario`, `/simular-vendas`, `/adiantar-vencimento`, `/adiantar-mensalidade`, `/compra-cartao`, `/virar-fatura`, `/decidir-contestacao` e `/decidir-sinistro`.

### Saúde

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/health` | Situação do gateway e da autenticação |

## 3. Rotas internas

As rotas internas só aceitam chamadas de `127.0.0.1` com a chave interna do serviço.

| Serviço | Rota | Descrição |
|---|---|---|
| Criptografia | `POST /interno/senha/hash`, `/interno/senha/verificar` | Argon2id |
| Criptografia | `POST /interno/token/gerar`, `/interno/token/hash` | Tokens aleatórios e seus hashes |
| Criptografia | `POST /interno/jwt/assinar`, `/interno/jwt/verificar` | JWT EdDSA com rotação de chaves |
| Criptografia | `POST /interno/dados/proteger`, `/abrir`, `/indice` | AES-256-GCM e índice cego. No máximo 50 itens para cifrar, 100 para abrir e corpo de até 64 KB |
| Autenticação | `POST /interno/sessao/validar` | Validação da sessão pelo gateway |
| Autenticação | `POST /interno/senha/confirmar` | Confirmação de senha pelos módulos. Aceita também o token facial `FACE.` |
| Biometria | `POST /interno/rosto/cadastrar`, `/interno/rosto/verificar` | Cadastro e comparação facial |
| Todos | `GET /interno/saude` | Verificação de saúde |
