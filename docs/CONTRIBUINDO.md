# Guia de contribuição

## 1. Branches

| Branch | Uso |
|---|---|
| `main` | Versão estável. Recebe alterações somente por Pull Request |
| `feat/<descricao>` | Nova funcionalidade |
| `fix/<descricao>` | Correção de defeito |
| `docs/<descricao>` | Somente documentação |
| `refactor/<descricao>` | Reorganização de código sem mudança de comportamento |

## 2. Mensagens de commit

O projeto segue o padrão [Conventional Commits 1.0.0](https://www.conventionalcommits.org/pt-br/v1.0.0/):

```
<tipo>(<escopo opcional>): <resumo no imperativo, até 72 caracteres>

<corpo: o que mudou e por quê, em tópicos>

BREAKING CHANGE: <o que deixa de ser compatível, se houver>
```

| Tipo | Quando usar |
|---|---|
| `feat` | Nova funcionalidade |
| `fix` | Correção de defeito |
| `docs` | Documentação |
| `test` | Testes |
| `refactor` | Reorganização sem mudança de comportamento |
| `perf` | Desempenho |
| `chore` | Manutenção, dependências e configuração |
| `security` | Correção ou reforço de segurança |

Exemplos de escopo: `frontend`, `auth`, `cripto`, `biometria`, `gateway`, `api`, `db`.

## 3. Versionamento

O projeto segue o [Versionamento Semântico](https://semver.org/lang/pt-BR/), no formato `MAIOR.MENOR.CORREÇÃO`.

| Parte | Quando incrementar |
|---|---|
| MAIOR | Mudança incompatível: migração obrigatória, rota removida ou contrato alterado |
| MENOR | Nova funcionalidade compatível |
| CORREÇÃO | Correção compatível |

A versão fica registrada em:

- `package.json` (raiz);
- `backend/package.json`;
- `frontend/package.json`;
- `frontend/app.json`, campo `expo.version`, exibido em Perfil e configurações.

## 4. Como publicar uma versão

1. Atualize a versão nos quatro arquivos listados acima.
2. Registre as alterações em `CHANGELOG.md`, na seção da nova versão.
3. Rode todos os testes (veja o `README.md`).
4. Faça o commit e crie a tag anotada:

   ```powershell
   git tag -a v2.0.0 -m "Parabon Bank 2.0.0"
   git push origin <branch> --tags
   ```

5. Abra o Pull Request para a `main`.

## 5. Regras do projeto

- Comente o código de forma clara, explicando o motivo de cada decisão, tanto no backend quanto no frontend.
- Mantenha os dados sensíveis cifrados, pelo serviço de criptografia.
- Calcule limites e saldos somente no servidor.
- Guarde valores monetários como inteiros em centavos.
- Crie toda alteração de banco como uma nova migração numerada, com o script `aplicar_NNN.ps1` correspondente. Nunca altere uma migração já aplicada.
- Não versione credenciais, `.env`, backups ou senhas de teste.
