# Variáveis de ambiente

[← Voltar ao README](../README.md)

Arquivo `.env` na raiz (modelo em `.env.example`). Em produção, as variáveis ficam no Railway.

| Variável | Descrição |
|---|---|
| `PORT` | Porta do app (padrão **3333**; em nuvem, a hospedagem define) |
| `NODE_ENV` | `production` no servidor: ativa cookie `Secure`, `trust proxy` e a checagem de segredos. Não usar localmente |
| `APP_URL` | URL pública do app, sem barra final. Usada nos links dos e-mails e na Redirect URI padrão |
| `SESSION_SECRET` | Segredo do cookie de sessão (aleatório, estável) — **obrigatório em produção** |
| `JWT_SECRET` | Segredo dos tokens JWT da API (opcional; usa `SESSION_SECRET` se vazio) |
| `ENCRYPTION_KEY` | Chave de 64 hex para cifrar os tokens do ML (estável) — **obrigatório em produção** |
| `DATABASE_URL` | SQLite — local: `file:./dev.db`; produção: `file:/data/prod.db` (volume) |
| `TZ` | Fuso do agendamento (padrão **America/Sao_Paulo**) |
| `RESEND_API_KEY` | Chave *sending access* do Resend. Vazia rodando local: os e-mails aparecem no terminal |
| `MAIL_FROM` | Remetente (padrão `Marketplace Helper <onboarding@resend.dev>`) |
| `ML_APP_ID` · `ML_APP_SECRET` | Credenciais do app único da plataforma no Mercado Livre |
| `ML_REDIRECT_URI` | Redirect URI do OAuth (padrão `${APP_URL}/api/ml/oauth/callback`) |
| `MOBILE_OAUTH_REDIRECT` | Deep link de retorno do app mobile (padrão `marketplacehelper://ml/oauth`) |
| `ADMIN_EMAILS` | E-mails dos administradores que recebem os pedidos de liberação, separados por vírgula |
| `TESTE_MAX_ANUNCIOS` | Máximo de anúncios sincronizados no modo teste (padrão `50`) |
| `TESTE_SYNCS_DIA` | Atualizações manuais por dia no modo teste (padrão `3`) |
| `TESTE_DIAS` | Duração do modo teste em dias (padrão `14`) |
| `ML_BUCKET_NAME` | Nome S3 completo do bucket do classificador. No Railway, vem de `BUCKET` |
| `ML_ENDPOINT` · `ML_REGION` | Endpoint base e região S3 da aba Credentials |
| `ML_ACCESS_KEY_ID` · `ML_SECRET_ACCESS_KEY` | Credenciais S3 usadas pelo app e pelo treinador |
| `ML_S3_URL_STYLE` | Formato de URL do bucket. Padrão `virtual`; use `path` se indicado em Credentials |
| `MODEL_POLL_MS` | Intervalo de recarga do classificador em milissegundos (padrão `21600000`, 6 horas) |
| `MODEL_CACHE_DIR` | Cache local do modelo (padrão `./tmp/models`) |
| `MODEL_BASE_URL` | Origem HTTP alternativa do modelo. Deixe vazia para carregar direto do bucket privado |
| `API_URL` · `ML_TOKEN` | URL pública do app e JWT de login usados pelo treinador para buscar feedback |

Em produção, o servidor **não inicia** sem `SESSION_SECRET` e `ENCRYPTION_KEY`, e avisa nos logs se
faltarem `APP_URL`, `RESEND_API_KEY`, `ML_APP_ID`, `ML_APP_SECRET` ou `ADMIN_EMAILS`.

Para gerar segredos:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
