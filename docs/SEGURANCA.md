# Segurança e privacidade

Este documento reúne os controles de segurança do Parabon Bank e a forma como eles atendem à Lei Geral de Proteção de Dados (Lei nº 13.709/2018).

## 1. Princípios

1. **Responsabilidade única:**
   - toda operação criptográfica é feita no serviço de criptografia;
   - nenhum código JavaScript cifra dados ou gera valores aleatórios.
2. **Privilégio mínimo:**
   - cada serviço escuta apenas em `127.0.0.1`, exceto o gateway;
   - cada serviço exige a própria chave interna;
   - cada serviço usa um usuário de banco com as permissões estritamente necessárias.
3. **Dado sensível sempre cifrado:**
   - CPF, CNPJ, e-mail, telefone, chaves Pix, descrições, dados de cartão, assinatura facial e segredo de 2FA são gravados cifrados;
   - eles só são decifrados para responder ao próprio titular.
4. **Decisão no servidor:**
   - limites, saldos, juros e tarifas são sempre calculados pelo backend;
   - o aplicativo apenas exibe os valores.

## 2. Criptografia

| Uso | Algoritmo |
|---|---|
| Senhas | Argon2id (tempo 3, memória 64 MiB, paralelismo 4) |
| Dados sensíveis | AES-256-GCM, com versão de chave para permitir rotação |
| Busca sem expor o dado | Índice cego HMAC-SHA256 |
| Tokens de acesso | JWT EdDSA (Ed25519), com identificador de chave (`kid`) |
| Identificadores de sessão e códigos | Gerador seguro do sistema operacional, armazenados apenas como hash |

Limites do serviço de criptografia:

- no máximo 50 itens para cifrar por chamada;
- no máximo 100 itens para abrir por chamada;
- corpo de até 64 KB.

## 3. Sessões

| Token | Duração | Armazenamento |
|---|---|---|
| Access token | 15 minutos | `SecureStore` do aparelho |
| Refresh token | Até 8 horas, sem prorrogação, trocado a cada renovação | `SecureStore`. No banco fica apenas o hash do `jti` |

- **Revogação:** todo access token é conferido contra a sessão. Logout, bloqueio ou troca de senha derrubam o acesso imediatamente.
- **Reuso de refresh token:**
  - um refresh token já trocado, se usado de novo, encerra a sessão inteira;
  - o evento é registrado na auditoria como `REUSO_REFRESH_TOKEN`.
- **Aparelhos conectados:**
  - cada sessão registra o IP e o último uso;
  - o IP aparece mascarado na tela;
  - o cliente pode desconectar um aparelho ou todos os outros.

## 4. Autenticação em duas etapas

- **Padrão:** TOTP (RFC 6238), código de 6 dígitos que muda a cada 30 segundos, compatível com Google Authenticator, Microsoft Authenticator e Authy.
- **Tolerância de relógio:** é aceito um período antes e um depois do atual.
- **Antirrepetição:** o mesmo período nunca é aceito duas vezes.
- **Códigos de reserva:**
  - são 8 códigos no formato `XXXXX-XXXXX`, sem caracteres ambíguos;
  - cada um vale uma única vez;
  - são armazenados apenas como hash.
- **Ativar, desativar ou gerar novos códigos:** exige a senha. O token facial não é aceito nessas operações.
- **Login com 2FA ativa:**
  - a senha correta gera um desafio de curta duração, com número limitado de tentativas;
  - a sessão só é criada depois do código.
- **OAuth 2.0:** a concessão `password` recusa contas com 2FA ativa.

## 5. Biometria facial

- **Modelos:** OpenCV YuNet para detectar o rosto e SFace para a assinatura facial. Os arquivos dos modelos têm o hash SHA-256 fixado.
- **Prova de vida:** o cliente envia duas fotos, uma de frente e outra com a cabeça virada. O giro é medido pela posição do nariz em relação aos olhos.
- **Comparação:** similaridade de cosseno com limiar 0,42.
- **Armazenamento:**
  - a foto nunca é gravada;
  - apenas a assinatura numérica é guardada, cifrada com AES-256-GCM;
  - o cliente pode apagá-la a qualquer momento.
- **Token facial:**
  - uma verificação bem-sucedida gera um token `FACE.` de uso único, válido por 2 minutos;
  - o token substitui a senha nas confirmações de operações.
- **Face Pay em lojas:** precisa ser ligado pelo cliente e respeita o limite que ele definir.

## 6. Gateway

- **Limite de corpo:** 10 KB por requisição, exceto nas rotas de biometria, que aceitam até 4 MB.
- **Limite de taxa por IP:**
  - autenticação;
  - renovação de sessão;
  - Pix e rotas que movimentam dinheiro;
  - rotas de configuração (2FA, troca de senha, contato);
  - demais rotas.
- **Cabeçalhos:** CORS restrito às origens configuradas e cabeçalhos de segurança HTTP.
- **HTTPS:** suportado com certificado próprio. Em produção, o HTTP deve ser desligado com `GATEWAY_PERMITIR_HTTP=false`.

## 7. Auditoria

Eventos relevantes ficam registrados com cliente, usuário, IP e resultado. Os usuários da aplicação não podem apagar nem alterar a auditoria. Exemplos:

- login;
- falha de login;
- troca de senha;
- ativação de 2FA;
- revelação de dados do cartão;
- contratação;
- pagamento.

## 8. LGPD

| Direito do titular | Onde é atendido |
|---|---|
| Acesso aos dados | Perfil e configurações → Meus dados |
| Correção | Alteração de e-mail e telefone, com confirmação de senha |
| Eliminação da biometria | Reconhecimento facial → Apagar |
| Informação sobre o tratamento | Perfil e configurações → Termos de uso e privacidade |
| Segurança | Cifragem, 2FA, controle de aparelhos e auditoria |

## 9. O que nunca deve ser versionado

- arquivos `.env` de qualquer serviço;
- chaves JWT e chaves de dados do serviço de criptografia;
- `database/backups/`, que contém dados pessoais;
- `database/usuarios_teste.txt`;
- `logs/`.

Todos esses caminhos estão no `.gitignore`.
