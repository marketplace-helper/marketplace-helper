# Rodando localmente

[← Voltar ao README](../README.md)

## Pré-requisitos

- **Node.js 22.13 ou superior** (desenvolvido em Node 24) — <https://nodejs.org>.
- **Git**.
- **Docker Desktop** — <https://www.docker.com/products/docker-desktop/>. Banco, migrações e (se
  quiser) o próprio app rodam nos containers do `docker-compose.yml`. Com Docker, Node e `npm install`
  no host são opcionais. No Windows com WSL, ative a integração em
  *Settings → Resources → WSL integration*.
- Para conectar uma conta do Mercado Livre: as credenciais do **app da plataforma** no ML
  (`ML_APP_ID`, `ML_APP_SECRET`), com a Redirect URI `http://localhost:3333/api/ml/oauth/callback`
  cadastrada e **PKCE** habilitado. Ver [Integração com o Mercado Livre](integracao-mercado-livre.md).
- E-mail: **não precisa**. Sem `RESEND_API_KEY`, o app rodando local escreve cada e-mail no
  terminal, com os links (ver [Sem e-mail](#sem-e-mail)). Com a chave do **Resend**, envia de verdade.

## 1. Obter o código

```bash
git clone https://github.com/bebaby-processosdigitais/marketplace-helper.git
cd marketplace-helper
```

## 2. Subir tudo com Docker (recomendado)

```bash
docker compose up        # ou: npm run docker
```

Um comando só, sem `npm install` nem `.env`. O compose sobe, em ordem:

1. **`postgres`**: o banco, na porta 5432;
2. **`migrate`**: aplica as migrações pendentes e grava as alíquotas tributárias
   (PIS/Cofins/CBS/IBS), depois sai. Roda a cada `up` e não estraga nada se não houver mudança;
3. **`app`**: o servidor em <http://localhost:3333>, com `node --watch` e as pastas `src/`,
   `public/`, `scripts/` e `prisma/` montadas do seu disco, então salvar um arquivo reinicia o app.

A primeira execução demora alguns minutos porque constrói a imagem (baixa o Node e roda o
`npm ci`). Depois disso, o cache torna as próximas execuções rápidas. Use
`docker compose up --build` (ou `npm run docker`) depois de mudar o `package.json`.

Sem `.env`, o app usa os segredos padrão de desenvolvimento, o que basta para criar conta e navegar.
Para conectar o Mercado Livre ou enviar e-mails, crie o `.env` (passo 4): o container `app` o lê
automaticamente. O `DATABASE_URL` do `.env` é ignorado dentro do container, que sempre usa o banco
do compose.

Comandos úteis:

- `docker compose down` para tudo (os dados ficam no volume `pgdata`);
- `docker compose down -v` apaga o banco inteiro, para começar do zero;
- `docker compose logs -f app` acompanha o log do servidor (inclui os e-mails locais, ver [Sem e-mail](#sem-e-mail));
- `docker compose exec app npm run conta:liberar -- seu@email.com` roda um script dentro do container;
- `docker compose run --rm migrate` reaplica migrações e seed depois de puxar uma migração nova
  com o app já rodando.

## 3. Alternativa: app no host, banco no Docker

Se preferir rodar o Node direto na máquina (debugger da IDE, por exemplo):

```bash
npm install
cp .env.example .env
npm run db:up    # sobe o Postgres, aplica as migrações e grava as alíquotas
npm run dev      # ou: npm start
```

O `db:up` faz numa só etapa o que antes eram três (`db:up`, `prisma migrate deploy`,
`seed:aliquotas`). Rode de novo sempre que puxar uma migração nova.

> **No Windows**, um duplo clique em **`INICIAR.BAT`** faz esse caminho: instala as dependências
> (na primeira vez), prepara o banco no Docker, libera a porta 3333 e abre o navegador.

## 4. O `.env` (opcional no Docker, obrigatório no host)

```bash
cp .env.example .env
```

Gere os segredos e cole no `.env`:

```bash
node -e "console.log('SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
```

Mínimo para subir no host:

```
PORT=3333
SESSION_SECRET=<valor_gerado>
ENCRYPTION_KEY=<valor_gerado>
DATABASE_URL="postgresql://mh:mh@localhost:5432/marketplace_helper?schema=public"
APP_URL=http://localhost:3333
```

Para o fluxo completo, preencha também `ML_APP_ID`, `ML_APP_SECRET` e, se quiser e-mails de
verdade, `RESEND_API_KEY`, `MAIL_FROM` e `ADMIN_EMAILS`. A lista completa está em [Variáveis de ambiente](variaveis-de-ambiente.md).

> Não defina `NODE_ENV=production` localmente: o *cookie* de sessão passa a exigir HTTPS e o login não "segura".
>
> Guarde a `ENCRYPTION_KEY`. Se ela mudar, os tokens do ML gravados no banco ficam ilegíveis e será
> preciso reconectar a conta.

### Vindo do SQLite

O script de cópia do SQLite para o Postgres (`scripts/sqlite-para-postgres.js`) foi removido
depois da virada de staging e produção. Se você ainda tem um `prisma/dev.db` com dados que quer
manter, recupere o script do histórico do git (commit `68a5b9e`) e rode
`node scripts/sqlite-para-postgres.js prisma/dev.db` num Postgres vazio e já migrado.

## 5. Endereços

- Aplicação: <http://localhost:3333>
- Documentação da API (Swagger): <http://localhost:3333/api/docs>
- `npx prisma studio` (no host) abre uma interface para ver e editar as tabelas.

## 6. Primeiro uso

1. **Crie uma conta** e libere direto no banco, sem e-mail:

   ```bash
   npm run conta:liberar -- seu@email.com
   # no Docker: docker compose exec app npm run conta:liberar -- seu@email.com
   ```

   Isso confirma o e-mail e coloca a conta em uso completo (`COMPLETO`). Para testar o modo teste,
   confirme pelo link que aparece no terminal (ver [Sem e-mail](#sem-e-mail)).
2. Em **Autorização**, clique em **Conectar com Mercado Livre** e autorize.
3. Em **Anúncios**, clique em **Atualizar tudo** para importar o catálogo.
4. Em **Produtos**, preencha **custos** e **medidas** por SKU; em **Regras**, informe as **alíquotas**.
5. Veja lucro, margem, *insights* e frete divergente no **Dashboard**.

## Sem e-mail

O app se considera **local** quando `NODE_ENV` não é `production` e não está no Railway (sem
`RAILWAY_ENVIRONMENT`). Rodando local:

- **Sem `RESEND_API_KEY`**, os e-mails não são enviados: aparecem no terminal com todas as
  variáveis, inclusive os links. Exemplo:

  ```
  [mail] (local, não enviado) confirmar-email → loja@exemplo.com
    STORE_NAME: Minha Loja
    ACTION_URL: http://localhost:3333/confirmar-email?token=...
  ```

  Copie o link para o navegador. Vale para confirmação, recuperação de senha, troca de e-mail e os
  e-mails dos admins (com `ADMIN_EMAILS` preenchido, os links de liberar/bloquear também aparecem).
  Os links usam o `APP_URL` do `.env`.
- **Os limites de tentativas por IP ficam desligados** (dá para criar várias contas de teste seguidas).
- Continua valendo o intervalo de 60 s entre dois e-mails do mesmo tipo para a mesma conta.

## Landing page (opcional)

```bash
cd landing-page
npm start        # ou duplo clique em INICIAR-LP.BAT
```

Abre em <http://localhost:8080>. Os botões *Entrar* e *Crie sua conta* usam `window.APP_URL` de
`landing-page/config.js` (padrão `http://localhost:3333`).

## Scripts

| Comando | Ação |
|---|---|
| `npm start` | Inicia o servidor (`node src/server.js`) |
| `npm run dev` | Inicia com *watch* (reinício automático ao salvar) |
| `npm run docker` | Sobe tudo no Docker: banco, migrações + alíquotas e app com *watch* (`docker compose up --build`) |
| `npm run db:up` | Sobe só o Postgres no Docker, aplica as migrações e grava as alíquotas |
| `npm run db:down` | Para os containers (os dados ficam no volume `pgdata`) |
| `npm run start:prod` | Aplica as migrações, grava as alíquotas e inicia (usado no deploy) |
| `npm run seed:aliquotas` | Grava/atualiza as linhas de `AliquotaTributaria` a partir de `prisma/seed/aliquotas.js` |
| `npm test` | Roda os testes (`node --test`, pasta `test/`) |
| `npm run prisma:migrate` | Cria/aplica migrações em desenvolvimento |
| `npm run prisma:generate` | Regenera o Prisma Client |
| `npm run prisma:studio` | Abre o Prisma Studio (inspeção visual do banco) |
| `npm run conta:liberar -- <email>` | Confirma o e-mail e libera o uso completo de uma conta no banco do `.env` |
| `npm run mock:anuncios -- <email>` | (só local) Grava 19 anúncios fictícios em 14 SKUs na conta, sem precisar do Mercado Livre. Rodar de novo substitui os fictícios (`MLB99…`) |
| `npm run wokwi:tunnel` | Abre um túnel HTTPS temporário para a porta local do app (ver [Balança no Wokwi](INTEGRACAO.md)) |

### Teste de integração da balança

Use um PostgreSQL separado para o teste. A integração cria contas e anúncios temporários e
valida o envio pela API, a leitura no site e o isolamento entre contas.

```bash
export SCALE_TEST_DATABASE_URL='postgresql://usuario:senha@localhost:5432/banco_de_teste?schema=public'
DATABASE_URL="$SCALE_TEST_DATABASE_URL" npx prisma migrate deploy
npm test
```

Sem `SCALE_TEST_DATABASE_URL` no ambiente do processo, `npm test` pula a integração IoT e roda
os demais testes, incluindo os de geometria com ArUco.

## Solução de problemas

- **Porta 3333 ocupada (`EADDRINUSE`):** há um servidor antigo rodando. O `INICIAR.BAT` libera a
  porta sozinho; manualmente, encerre o processo Node.
- **A tela mostra código antigo:** reinicie o servidor (ou use `npm run dev`).
- **Campos do Prisma "unknown" / coluna inexistente:** no Docker, `docker compose up --build`; no host, `npm run db:up` e `npx prisma generate`.
- **Porta 5432 ou 3333 ocupada ao subir o compose:** há outro Postgres ou o app rodando no host; pare-o ou rode só `npm run db:up`.
- **Login não "segura":** remova `NODE_ENV=production` do `.env`.
- **E-mail de confirmação não chega:** local, deixe `RESEND_API_KEY` vazia e pegue o link no terminal,
  ou use `npm run conta:liberar -- <email>`. Com Resend: confira `RESEND_API_KEY` e `MAIL_FROM`
  (com `onboarding@resend.dev`, só o e-mail dono da conta Resend recebe) e olhe o lixo eletrônico.
- **Erro ao conectar o Mercado Livre:** a Redirect URI do painel do ML precisa ser **idêntica** a
  `ML_REDIRECT_URI` (padrão `APP_URL + /api/ml/oauth/callback`), com PKCE habilitado.
- **Banner "reconectar":** a conexão está em `reconnect_required` (refresh recusado ou revogado);
  clique em **Conectar com Mercado Livre** de novo.
- **Imagens/permalinks ausentes em anúncios antigos:** rode um **Atualizar tudo**.
