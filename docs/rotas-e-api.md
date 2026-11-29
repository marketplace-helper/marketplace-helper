# Rotas e API

[← Voltar ao README](../README.md)

## Rotas web

**Públicas:** `GET/POST /login` · `GET/POST /register` · `GET/POST /recuperar-senha` ·
`GET/POST /redefinir-senha` · `GET /verifique-email` · `GET /confirmar-email` ·
`GET /confirmar-novo-email` · `GET/POST /logout` · `GET/POST /admin/contas/acao` (links dos e-mails
aos administradores; o token do link é a autorização).

**Protegidas (exigem login):**

| Método | Rota | Função |
|---|---|---|
| GET | `/` · `/dashboard` | Painel de KPIs e *insights* |
| GET | `/anuncios` | Lista de anúncios (busca, ordenação, `?filter=`) |
| GET | `/produtos` | Produtos por SKU (custo, medidas, frete cobrado × real) |
| POST | `/produtos/custo` | Define o custo de um SKU |
| POST | `/produtos/medidas` | Define as medidas de um SKU e devolve a comparação de frete |
| GET | `/medir` · `/medir/peso` | Medição com fotos ArUco e consulta da pesagem enviada pela balança |
| GET | `/frete` · `/frete/medidas` | Calculadora de frete com consulta de dimensões e peso por SKU |
| GET/POST | `/regras` | Regras de negócio (impostos/custos) |
| GET/POST | `/simulador` | Simulador de anúncio |
| GET | `/auth` · GET `/ml/conectar` · POST `/ml/desconectar` | Conexão com o Mercado Livre |
| POST | `/sync` · `/sync/selection` · GET `/sync/status` | Sincronização e progresso |
| POST | `/settings/zip` | CEP de cálculo de frete |
| GET | `/export` | Exporta Excel |
| GET | `/conta` · POST `/conta/perfil` · `/conta/senha` | Minha conta |

A lista completa está em `src/routes/index.js`.

## API JSON (`/api`)

Para o front-end React, o app React Native e o dispositivo IoT. Autenticação por **JWT**
(`Authorization: Bearer <token>`), independente da sessão web; **CORS** liberado em `/api`.

- Swagger UI: **`/api/docs`**
- Especificação OpenAPI: **`/api/openapi.json`** (fonte em `src/docs/openapi.js`)

| Método | Rota | Função |
|---|---|---|
| POST | `/api/login` · `/api/register` | Autentica/cria conta e devolve `{ token, user }` (públicas) |
| GET | `/api/me` | Usuário autenticado e status da conexão com o ML |
| GET | `/api/dashboard` | KPIs, *insights* e frete divergente |
| GET | `/api/anuncios` | Anúncios (`search`, `sort`, `dir`, `filter`, `page`) |
| GET | `/api/produtos` | Produtos por SKU |
| POST | `/api/produtos/:sku/custo` · `/api/produtos/:sku/medidas` | Custo / medidas do SKU |
| GET/PUT | `/api/regras` | Regras de negócio (alíquotas, `regime`, `ufOrigem`, `creditoCompra`; campos novos ausentes no PUT são mantidos) |
| GET | `/api/tributos/aliquotas?ano=` | Alíquotas aplicadas ao usuário (regime, data, linhas por tributo) |
| GET | `/api/frete/estimar` | Calculadora de frete por cubagem |
| GET/PUT | `/api/config` · `/api/config/cep` | CEP e última sincronização |
| POST/GET | `/api/sync` · `/api/sync/status` | Sincronização e progresso |
| POST | `/api/ml/oauth/start` | Inicia o OAuth e devolve `{ url }` (app mobile) |
| GET · DELETE | `/api/ml/connection` | Status da conexão ML / desconectar |
| GET | `/api/ml/oauth/callback` | (pública) Retorno do ML; redireciona ao web ou ao deep link |
| POST | `/api/ml/webhooks` | (pública) Notificações do ML (`items`, `orders_v2`) |
| POST | `/api/iot/medidas` | Leitura do dispositivo (peso + dimensões), salva no SKU |
| POST | `/api/iot/scale/register` | Registra a instância da balança pelo código de pareamento |
| POST | `/api/iot/scale/session` | Abre uma sessão de pesagem com JWT do usuário |
| POST | `/api/iot/scale/handshake` | Entrega o token de pesagem à balança, se houver sessão ativa |
| POST | `/api/iot/scale/measurement` | Confirma uma pesagem por sessão e atualiza o peso do SKU |
| GET | `/api/iot/scale/session/:id` | Consulta o status e o peso confirmado com JWT do usuário |
| DELETE | `/api/iot/scale/device/:id` | Revoga o vínculo da balança com JWT do proprietário |

As regras de negócio são as mesmas da web: a API só serializa em JSON os resultados dos *services*.

### Smart Scale 2.1

A balança gera um código hexadecimal de 32 caracteres por inicialização. O registro sem vínculo
expira em 10 minutos. Para a primeira pesagem, o cliente autenticado envia
`{ deviceId, pairingCode, sku }` e recebe `{ sessionId, bindingId, expiresAt }`.
Nas próximas sessões, pode omitir o código para usar o vínculo mais recente daquele dispositivo
na conta. Uma nova sessão cancela a anterior ainda pendente para a mesma instância.

O firmware consulta o handshake com `{ deviceId, pairingCode }`. A resposta é `204` sem sessão,
`404` se o registro estiver indisponível, ou `200` com `{ sessionToken, expiresIn }`.
A sessão dura até 120 segundos a partir da criação. O firmware confirma com
`{ deviceId, sessionToken, pesoKg, capturadoEm? }`. O peso deve ser um número entre 0,020 e
10 kg e o horário opcional deve estar em ISO 8601 com fuso. O primeiro envio retorna `201`.
Reenviar o mesmo token retorna `200` com o resultado confirmado, sem atualizar o peso novamente.

O cliente consulta `GET /api/iot/scale/session/:id` com o `sessionId` e recebe os campos
`sessionId`, `status`, `pesoKg`, `capturadoEm`, `confirmadoEm` e `expiresAt`.
Os estados possíveis são `pending`, `confirmed`, `expired`, `cancelled` e `revoked`.
Para revogar o dispositivo, use `DELETE /api/iot/scale/device/:id` com o `bindingId`.
Em produção, use HTTPS. A rotação de `SESSION_SECRET` exige um novo pareamento no firmware.
