# Banco de dados

## 1. Visão geral

| Item | Valor |
|---|---|
| Sistema | MySQL 8 |
| Esquema | `sistema_bancario` |
| Usuário da autenticação | `parabon_auth` |
| Usuário dos módulos | `parabon_api` |

As migrações partem do esquema `sistema_bancario` original, que já deve existir antes da migração 001.

Nenhum usuário da aplicação tem permissão para apagar registros financeiros ou alterar a tabela de auditoria. As senhas desses usuários são geradas aleatoriamente pela migração 002 e gravadas apenas nos arquivos `.env`, que não são versionados.

## 2. Como aplicar uma migração

Cada migração tem um script `aplicar_NNN.ps1`, executado pelo administrador do banco na raiz do projeto, com o MySQL ligado:

```powershell
powershell -ExecutionPolicy Bypass -File database\aplicar_019.ps1
```

O script:

1. pede a senha do usuário `root`, que nunca é gravada;
2. faz um backup em `database/backups/`, pasta não versionada porque contém dados pessoais;
3. executa o arquivo `.sql`;
4. confere se as tabelas e permissões esperadas foram criadas.

Aplique as migrações em ordem numérica, uma única vez cada. Se algo falhar, restaure o backup gerado pelo próprio script antes de tentar de novo.

## 3. Migrações

| Nº | Arquivo | Script | Conteúdo |
|---|---|---|---|
| 001 | `001_seguranca_estrutura.sql` | `aplicar_seguranca.ps1` | Colunas cifradas e índices cegos para CPF, e-mail, telefone e chaves Pix; tabelas de sessão e auditoria |
| 002 | `002_usuarios.sql` | `aplicar_seguranca.ps1` | Usuários `parabon_auth` e `parabon_api` com privilégio mínimo |
| 003 | `003_remover_texto_puro.sql` | `aplicar_seguranca.ps1` | Remove as colunas em texto puro depois da cifragem |
| 004 | `004_conta_empresarial.sql` | `aplicar_cnpj.ps1` | Conta empresarial (CNPJ), razão social e nome fantasia |
| 005 | `005_cobranca_credito.sql` | `aplicar_005.ps1` | Cobranças, crédito e descrições de movimentação cifradas |
| 006 | `006_boleto.sql` | `aplicar_006.ps1` | A cobrança passa a ser um boleto com linha digitável |
| 007 | `007_credito_regulado.sql` | `aplicar_007.ps1` | Crédito regulado: IOF, CET, contrato, quitação e arrependimento |
| 008 | `008_antecipacao_recebiveis.sql` | `aplicar_008.ps1` | Antecipação de recebíveis |
| 009 | `009_boleto_parcela.sql` | `aplicar_009.ps1` | Um boleto para cada parcela de empréstimo (carnê) |
| 010 | `010_cartoes.sql` | `aplicar_010.ps1` | **Substituída pela 011.** Mantida apenas para histórico |
| 011 | `011_cartao_emitido.sql` | `aplicar_011.ps1` | Tabela `cartao_emitido`: cartões virtual, virtual 24h e corporativo |
| 012 | `012_cartao_funcionario.sql` | `aplicar_012.ps1` | Cartão corporativo vinculado ao CPF do funcionário (`titular_cpf_hash`, `bloqueado_por`, `ativado_em`) |
| 013 | `013_seguros.sql` | `aplicar_013.ps1` | `seguro_apolice`, `seguro_pagamento` e `seguro_sinistro` |
| 014 | `014_fatura_lembretes.sql` | `aplicar_014.ps1` | `fatura_config`, `cartao_fatura`, `cartao_compra`, `fatura_lancamento`, `lembrete_config` e `lembrete` |
| 015 | `015_contexto_contestacao.sql` | `aplicar_015.ps1` | `anotacao` (etiqueta e nota) e `contestacao`. Depende da 014 |
| 016 | `016_biometria_facial.sql` | `aplicar_016.ps1` | `biometria_facial` (assinatura cifrada) e `biometria_token` |
| 017 | `017_vinculo_empresa.sql` | `aplicar_017.ps1` | `vinculo_empresa`: conta CNPJ ligada ao CPF do dono, somente leitura |
| 018 | `018_maquininha.sql` | `aplicar_018.ps1` | `cobranca_presencial`, Face Pay em lojas e os tipos `PAGAMENTO_PRESENCIAL` e `VENDA_RECEBIDA`. Depende da 014 e da 016 |
| 019 | `019_configuracoes_2fa.sql` | `aplicar_019.ps1` | `usuario_dois_fatores`, `usuario_codigo_reserva`, `login_desafio` e colunas `ip` e `ultimo_uso` em `sessao` |

## 4. Dados protegidos

| Dado | Forma de armazenamento |
|---|---|
| Senha | Hash Argon2id |
| CPF, CNPJ e e-mail | AES-256-GCM e índice cego HMAC-SHA256 para busca e unicidade |
| Telefone | AES-256-GCM |
| Chave Pix | AES-256-GCM e índice cego |
| Descrições de movimentação | AES-256-GCM |
| Número, validade e nome impresso do cartão | AES-256-GCM. O CVV não é armazenado |
| Assinatura facial | AES-256-GCM. A foto não é armazenada |
| Segredo da autenticação em duas etapas | AES-256-GCM |
| Códigos de reserva | Hash. O código em texto é mostrado uma única vez |
| Sessão (refresh token) | SHA-256 do identificador `jti` |

Quem copiar o banco não consegue ler esses dados, porque as chaves de cifragem ficam apenas no `.env` do serviço de criptografia.

## 5. Dados de teste

O script `database/criar_usuarios_teste.py` cria contas de teste e grava as senhas em `database/usuarios_teste.txt`. Esse arquivo não é versionado.
