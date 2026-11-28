# Deploy (Railway)

[← Voltar ao README](../README.md)

A aplicação precisa de: **processo sempre ligado** (o *cron* roda dentro do servidor), **disco
persistente** (o banco SQLite é um arquivo) e **HTTPS com domínio público** (exigido pela Redirect URI
do Mercado Livre). O **[Railway](https://railway.com)** atende aos três. Evite planos que hibernam o
app ou não têm disco persistente (Render *free*, Vercel, Netlify): neles o *cron* não dispara e o
banco é apagado a cada reinício.

## Ambientes e fluxo de branches

| Ambiente | Branch | Domínio |
|---|---|---|
| `production` | `main` | `https://app.marketplacehelper.com.br` (landing page em `www.`) |
| `staging` | `dev` | domínio `*.up.railway.app` gerado pelo Railway |

Fluxo: *feature* → PR para `dev` → testar no staging → PR `dev` → `main`. O merge em `dev` já faz
deploy e aplica as migrações no staging. Cada ambiente tem segredos e volume próprios.

## 1. Criar o serviço

1. No Railway: **New Project → Deploy from GitHub repo** e selecione o repositório. O `npm install`
   roda o `postinstall` (`prisma generate`).
2. Em **Settings → Deploy → Custom Start Command**: `npm run start:prod`.
   Esse script aplica as migrações **a cada inicialização** (e não no *build*, porque o volume só
   fica disponível com o serviço rodando), grava as alíquotas tributárias (`prisma/seed/aliquotas.js`,
   por *upsert*; ver [Impostos](impostos.md#como-atualizar-uma-alíquota)) e depois sobe o servidor.

## 2. Volume

**Add Volume** com *mount path* **`/data`**. É onde fica o `prod.db`; sem ele, os dados se perdem a cada deploy.

## 3. Variáveis

Em **Variables** (segredos **novos**, diferentes dos locais e de outros ambientes):

```
NODE_ENV=production
DATABASE_URL=file:/data/prod.db
APP_URL=https://<domínio>
SESSION_SECRET=<gerado>
JWT_SECRET=<gerado>
ENCRYPTION_KEY=<gerado>
TZ=America/Sao_Paulo
RESEND_API_KEY=<chave>
MAIL_FROM=Marketplace Helper <nao-responda@mail.marketplacehelper.com.br>
ML_APP_ID=<id>
ML_APP_SECRET=<secret>
ML_REDIRECT_URI=https://<domínio>/api/ml/oauth/callback
ADMIN_EMAILS=<e-mails>
```

Não defina `PORT`: o Railway injeta a porta. No staging, `APP_URL` e `ML_REDIRECT_URI` podem usar
`${{RAILWAY_PUBLIC_DOMAIN}}` para acompanhar o domínio. Descrição de cada variável em
[Variáveis de ambiente](variaveis-de-ambiente.md).

## 4. Domínio

**Settings → Networking → Generate Domain** (ou domínio próprio). Confira se a tela de login abre e
se `/api/docs` responde.

## 5. Mercado Livre

No painel do app ML, cadastre a Redirect URI **idêntica** a `ML_REDIRECT_URI`, habilite PKCE e
configure as notificações (`https://<domínio>/api/ml/webhooks`, tópicos `items` e `orders_v2`).
Ver [Integração com o Mercado Livre](integracao-mercado-livre.md).

## 6. Verificação

Nos logs do deploy devem aparecer:

```
All migrations have been successfully applied.
  Marketplace Helper rodando em http://localhost:<porta>
  Sincronização automática agendada para 00:00 e 12:00 (America/Sao_Paulo).
```

Se aparecer `Variáveis de ambiente obrigatórias em produção ausentes`, falta `SESSION_SECRET` e/ou
`ENCRYPTION_KEY`. Se os dados somem após um deploy, o `DATABASE_URL` não aponta para o volume ou o
volume não está em `/data`.

## 7. Classificador de anúncios com bucket privado

### Configurar o bucket

1. Abra o ambiente `production` no projeto Railway e adicione um **Bucket** chamado `modelos-ml`.
   Se já existe um bucket dedicado ao classificador, use o existente. Use outro bucket em staging.
2. Na aba **Variables** do serviço web, adicione as referências abaixo. Se o bucket tem outro nome
   no painel, troque `modelos-ml` pelo nome exibido. O valor de `BUCKET` inclui o sufixo atribuído
   pelo Railway e é o nome S3 usado pela aplicação.

   ```dotenv
   ML_BUCKET_NAME=${{modelos-ml.BUCKET}}
   ML_ENDPOINT=${{modelos-ml.ENDPOINT}}
   ML_REGION=${{modelos-ml.REGION}}
   ML_ACCESS_KEY_ID=${{modelos-ml.ACCESS_KEY_ID}}
   ML_SECRET_ACCESS_KEY=${{modelos-ml.SECRET_ACCESS_KEY}}
   MODEL_CACHE_DIR=/data/models
   MODEL_POLL_MS=300000
   ```

3. Confira o **URL Style** na aba **Credentials**. Buckets novos usam `virtual`, que é o padrão
   do app. Para um bucket antigo marcado como `path`, defina `ML_S3_URL_STYLE=path`. Remova
   `MODEL_BASE_URL` do serviço se ela estiver definida, para habilitar a leitura autenticada.
   Aplique as mudanças e faça o deploy da branch do ambiente.

[Documentação do Railway sobre Storage Buckets](https://docs.railway.com/storage-buckets)

### Treinar e publicar o primeiro modelo

O Node no Railway carrega o modelo. O Python roda na sua máquina e usa a API HTTPS do ambiente
escolhido. Enquanto o bucket estiver vazio, a tela **Anúncios** oferece a escolha manual da classe.
Use uma conta com feedback de anúncios reais. O treinador mantém o feedback mais recente de cada
anúncio dessa conta. Os dados do seed ficam fora da publicação.

Instale os requisitos do treinador e confirme que a CLI do Railway está autenticada no projeto.
Troque `marketplace-helper` pelo nome do serviço web se ele for diferente no painel.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements.txt
railway run --no-local --environment production --service marketplace-helper \
  .venv/bin/python scripts/train.py --check-bucket
```

Obtenha o JWT da conta pelo `POST /api/login`, disponível em `/api/docs` no domínio de produção.
No Bash, leia o token sem mostrá-lo no terminal. Use o domínio configurado em `APP_URL`.

```bash
read -rsp 'Token da API de produção: ' ML_TOKEN
export ML_TOKEN
railway run --no-local --environment production --service marketplace-helper \
  env API_URL=https://app.marketplacehelper.com.br \
  .venv/bin/python scripts/train.py --dry-run
```

Com o resultado do teste aprovado, repita o comando sem `--dry-run` e execute `unset ML_TOKEN`.
Por padrão, a exportação exige 300 anúncios, 30 exemplos de cada uma das quatro classes
no treino, um exemplo de cada classe no teste e F1 macro de pelo menos 0,45. Um log
`Treinamento sem exportação` indica que o bucket não foi atualizado.

A CLI injeta as variáveis do serviço no processo local. Se estiver usando credenciais da aba
**Credentials** diretamente, exporte as cinco variáveis `ML_*` do bucket no terminal, além de
`API_URL` e `ML_TOKEN`, e execute o Python sem `railway run`.
[Referência de `railway run`](https://docs.railway.com/cli/run)

### Verificar e reverter um modelo

- Repita `--check-bucket` para confirmar que o manifesto `latest.json` aponta para um arquivo
  ONNX válido e com o hash esperado. Se o Railway responder `NoSuchBucket`, confira o nome S3
  completo em **Credentials**, o ambiente e `ML_S3_URL_STYLE`.
- Depois do próximo ciclo de atualização, confira `[ml] modelo <versão> carregado.` nos logs
  e abra **Anúncios** para confirmar as classificações. O cache em `/data/models` permite
  iniciar com o modelo anterior se o bucket estiver temporariamente indisponível.
- Para voltar a uma versão já publicada, copie `models/meta-<versão>.json` para `latest.json`
  no mesmo bucket com um cliente S3. Preserve o arquivo ONNX apontado por esse manifesto.
  O serviço carrega essa versão no próximo ciclo.

## Landing page

1. Em `landing-page/config.js`, aponte `window.APP_URL` para o app publicado.
2. No mesmo projeto: **+ Create → GitHub Repo**, mesmo repositório.
3. **Settings → Source → Root Directory**: `landing-page` (usa o `package.json` da pasta, sem dependências).
4. (Opcional) **Watch Paths**: `/landing-page/**`.
5. **Generate Domain**. Não precisa de volume nem variáveis.

Por ser estática, também pode ir para GitHub Pages, Netlify ou Vercel.

## Backup

O banco inteiro é o arquivo `/data/prod.db`. Use os *backups* de volume do Railway ou baixe o arquivo periodicamente.
