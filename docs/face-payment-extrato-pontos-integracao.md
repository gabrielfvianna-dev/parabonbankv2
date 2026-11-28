# Integração Face Payment, extrato e pontos

## Estado desta entrega
As telas Expo estão criadas. As rotas abaixo são contratos propostos para o backend; ainda não existem nesta branch. A confirmação facial e o PIN devem ser implementados pelo responsável pelo backend. A interface não aprova nem movimenta dinheiro em modo de demonstração.

## Fluxo de cobrança
1. Vendedor autenticado informa débito/crédito, valor e parcelas (1 a 4; parcelamento somente no crédito acima de R$ 50,00).
2. Backend cria cobrança pendente vinculada ao vendedor e retorna uma referência opaca/expiração.
3. Pagador realiza identificação facial no serviço especializado e informa PIN de seis dígitos.
4. Backend valida prova facial e PIN de forma independente, aplica rate limit/bloqueio e confirma atomicamente a transação.
5. Débito: debita conta do pagador e credita conta do vendedor.
6. Crédito: registra obrigação na fatura do pagador e credita o vendedor; não debita o saldo do pagador na compra.
7. Somente após confirmação, credita 10 pontos por real inteiro ou regra proporcional documentada ao vendedor e incrementa vendas Face Payment.

O serviço Python de face não deve movimentar saldo, criar lançamentos ou decidir regras financeiras. O Node.js é a autoridade da transação. Não registrar PIN, imagem facial, template biométrico ou tokens de prova em logs.

## Contratos sugeridos
- POST /api/face-payment/cobrancas { amount, method: "DEBITO"|"CREDITO", installments }
  - autenticação: vendedor; cria intenção pendente, sem movimentação.
- POST /api/face-payment/:reference/confirmar { faceProof, pin }
  - autenticação/sessão apropriada ao pagador; só conclui após verificação facial real + PIN.
- GET /api/face-payment/fatura
  - pagador: { valorProximaFatura, vencimento? }.
- POST /api/face-payment/fatura/pagar
  - paga fatura em transação MySQL; saldo insuficiente retorna HTTP 422 sem alterar dados.
- GET /api/pontos/me
  - { saldoPontos, vendasFacePayment }.
- POST /api/pontos/resgatar { benefitId }
  - transação MySQL; valida saldo, debita pontos uma única vez e registra histórico.
  - cashback de R$ 10,00: credita conta e cria transação de extrato identificada como cashback do programa.
  - vouchers: só informar envio após integração real de e-mail; mensagem prevista: "Um voucher foi enviado para seu email com o link da recompensa".
- GET /api/contas/:id/extrato deve incluir identificador, data/hora e detalhes da contraparte para Pix recebido e Face Payment: nome, CPF e método.

## Persistência a definir pelo backend
- Registrar a venda com vendedor, conta do vendedor, pagador, conta do pagador, valor, método, parcelas, status e referência de Face Payment.
- Fatura: ciclo, vencimento, valor, status e parcelas/lançamentos; pagamento da fatura deve ser atômico e validar saldo disponível.
- Pontos: usar pontos_cliente como saldo atual, pontos_movimentacao como livro de eventos e venda como fonte para contagem de vendas aprovadas. Evitar criar uma segunda tabela de saldo.
- Extrato: gravar as duas pontas da operação (pagador e vendedor) em transacao, com identificadores relacionados e tipo claro para crédito/débito/cashback.

## Regras de segurança e consistência
- Dinheiro sempre em DECIMAL/centavos, nunca float para cálculos.
- Travar contas em ordem consistente com SELECT ... FOR UPDATE.
- Idempotência obrigatória na confirmação, pagamento de fatura e resgate.
- Nenhuma confirmação facial de demonstração pode aprovar transação.
- Não aceitar valor, parcelas, pagador ou vendedor confiados apenas ao cliente; revalidar tudo no Node.
- Não expor CPF completo desnecessariamente; mascarar em listagens e exibir detalhes somente para usuários autorizados.
