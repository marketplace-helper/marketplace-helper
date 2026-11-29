# Smart Scale 2.1 — contrato proposto

O firmware não contém JWT. Configure ROOT_CA com o certificado PEM da autoridade raiz confiável da API (não é segredo). Sem isso a rede fica desabilitada. O relógio NTP precisa estar sincronizado para TLS. Não publique o código de pareamento mostrado no Serial Monitor.

Rotas novas, ainda não implementadas no backend:

- POST /api/iot/scale/register: {deviceId,pairingCode}. Registra instância temporária, sem conceder acesso a dados. Resposta 201. Não substituir registros existentes de terceiros; limitar taxa e expirar registros não vinculados. Identificar instância pelo código aleatório, não apenas deviceId.
- POST /api/iot/scale/session: Authorization: Bearer JWT do usuário; {deviceId,pairingCode,sku}. Validar usuário, propriedade do SKU e código de pareamento. Criar sessão de uso único, duração máxima 120 s. Retornar ID público da sessão ao app. Código de pareamento deve ser informado no app uma vez por inicialização do simulador; sessões posteriores podem usar vínculo autenticado mantido no servidor.
- POST /api/iot/scale/handshake: {deviceId,pairingCode}. Validar vínculo; retornar 204 sem sessão ou 200 {sessionToken,expiresIn} com token opaco aleatório (32 bytes em hex, por exemplo) e segundos restantes. Não renovar expiração a cada consulta. Retornar 404 se registro expirou. Nunca retornar JWT ou SKU.
- POST /api/iot/scale/measurement: {deviceId,sessionToken,pesoKg,capturadoEm?}. Validar token, expiração, dispositivo, peso finito entre 0.020 e 10 kg. Resolver userId e SKU pela sessão. Registrar usando serviço existente e consumir sessão atomicamente em transação SQLite. Repetição do mesmo token deve devolver resultado anterior sem duplicar registro. Retornar 201 (ou 200 se já gravado).
- GET /api/iot/scale/session/:id: JWT do usuário; validar propriedade, retornar status e peso confirmado para o Web/App.

Não registrar tokens ou códigos em logs HTTP. Guardar hashes de credenciais no banco. Usar HTTPS validado. O código de pareamento é credencial temporária em RAM e não deve ser compartilhado. A API deve limitar tentativas, impedir vinculação indevida e permitir revogação. O firmware consulta a API aproximadamente a cada segundo e não envia peso sem autorização. A capacidade virtual é limitada por software a 10 kg, usando célula Wokwi de 50 kg; o fator 420 unidades/kg foi preservado do original. Não compilado/testado no Wokwi.
