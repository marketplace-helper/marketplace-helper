# Balança no Wokwi

[← Voltar ao README](../README.md)

O firmware envia `{ sku, pesoKg }` para `POST /api/iot/medidas` com o token do
login da API. O peso é gravado no SKU da conta e aparece na página **Medir**.
A página recebe pesagens consecutivas de mesmo valor.

## Rodar localmente com o gateway público gratuito

1. Com o [PostgreSQL local configurado](rodando-localmente.md), rode
   `npm run prisma:migrate` e `npm run dev`.
2. Com as dependências de desenvolvimento instaladas, rode `npm run wokwi:tunnel`
   em outro terminal. Na primeira execução, o pacote `cloudflared` baixa o
   executável, caso necessário. O comando lê a mesma
   `PORT` do app e imprime uma URL temporária `https://…trycloudflare.com`. O
   túnel é gratuito e funciona sem conta ou domínio. Use uma conta e dados de
   teste enquanto o app estiver acessível pelo endereço público.
3. Abra `http://localhost:3333/api/docs` (ajuste a porta se necessário). Em
   **Autenticação**, execute `POST /api/login` com a conta de teste que possui
   o SKU e copie o `token` da resposta.
4. Carregue os [arquivos da simulação](../firmware/wokwi) no projeto Wokwi e
   inicie com o gateway público padrão. No monitor serial, envie uma linha
   de cada vez, usando a URL impressa no passo 2 e o token do passo 3.

   ```text
   ENV=DEV
   URL=https://exemplo.trycloudflare.com
   TOKEN=<token>
   SKU=<código exato do produto>
   ```

5. No app local, abra **Medir**, selecione o mesmo SKU e clique em **Receber peso**.
   Quando a página pedir o envio, ajuste a carga no HX711, aguarde o LED verde
   e pressione **ENVIAR**. O monitor serial mostra `HTTP 201` e o campo de peso
   é preenchido em até dois segundos após a gravação.

O firmware aguarda até 15 segundos pelo Wi-Fi e pela sincronização do relógio.
Se o monitor serial mostrar `rede -1`, reinicie a simulação com o gateway público
padrão e aguarde `[wifi] conectado` antes de enviar. `rede -2` indica que o relógio
ainda espera pela sincronização NTP.

Se aparecer `ESP_ERR_HTTP_CONNECT`, use `ENV` no monitor serial para conferir
a URL configurada e abra `https://<host-do-tunel>/api/openapi.json` no navegador.
Um documento JSON confirma que o túnel chega à API local pelo navegador. Se
funcionar no navegador e falhar no Wokwi, as linhas `[tls]` e `[rede]` mostram
o erro da conexão do ESP32, o tempo gasto e o endereço usado.

Ao reiniciar o túnel, informe o novo `URL=` e reaplique o `TOKEN=`. Você pode
reutilizar o token enquanto válido para a mesma API local. Para atualizar o
produto, envie outro `SKU=`. Para encerrar o acesso público, pare o túnel com
`Ctrl+C`.

Para usar a API hospedada, envie `ENV=PROD`, o token e o SKU desse ambiente.
O firmware já aponta para `https://app.marketplacehelper.com.br`.

Para testar no staging, selecione `ENV=DEV` e use o domínio HTTPS do staging em `URL=`.
Gere o JWT e escolha o SKU no próprio staging.

## Controles da balança

- **TARA** zera a leitura com a carga atual. O firmware aceita leituras estáveis de **20 g a 10 kg**.
- **MODO** alterna entre manual e automático. No manual, pressione **ENVIAR** quando o peso
  estabilizar. No automático, a balança envia ao estabilizar e volta a esperar uma nova carga
  depois que a leitura volta para perto de zero.
- **Visor e LEDs.** O visor mostra o peso, o ambiente e a conexão Wi-Fi. O LED verde indica peso
  estável, o amarelo indica envio pendente e o vermelho indica erro ou sobrecarga.
- O monitor serial também aceita `TARA`, `AUTO`, `MANUAL` e `ENVIAR`. O comando `ENV` mostra o
  ambiente ativo e o endereço. O firmware guarda token e SKU por ambiente.

Abra **Receber peso** antes de colocar a carga no modo automático. A página espera uma nova
pesagem por até cerca de um minuto.

## Testar o túnel e a API pelo navegador

1. Abra `/api/docs` na URL do túnel. Em **Authorize**, cole o JWT da conta de teste. O Swagger
   envia o token no cabeçalho `Authorization: Bearer <token>`. Mantenha o JWT fora da URL e do
   código compartilhado da simulação.
2. Na página local **Medir**, selecione o SKU e clique em **Receber peso**.
3. No Swagger, execute `POST /api/iot/medidas` com `{"sku":"<SKU de teste>","pesoKg":2.5}`.
   Confira `HTTP 201` e a mensagem **Peso recebido** na página **Medir**. Essa chamada grava
   o peso no SKU de teste e permite verificar o túnel, a API e a página durante um diagnóstico
   de conexão do ESP32.

[Gateway público do Wokwi](https://docs.wokwi.com/guides/esp32-wifi#the-public-gateway) ·
[Túnel temporário do Cloudflare](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
