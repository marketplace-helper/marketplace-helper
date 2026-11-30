# Limitações conhecidas e próximos passos

[← Voltar ao README](../README.md)

- **Impostos:** o modelo é por conta, não por produto (sem NCM, ST, monofásico ou alíquota reduzida
  por SKU); o Simples não tem campo para o DAS; venda interestadual e DIFAL são % fixos. As alíquotas
  de CBS/IBS de 2027 em diante são estimativas. Detalhes em [Impostos](impostos.md#limitações-atuais).
- **Vencedor do catálogo:** o KPI "No catálogo" conta anúncios **no** catálogo; saber quem está
  **ganhando** o *buy box* exigiria uma chamada `price_to_win` por item na sincronização.
- A medição em `/medir` depende da posição do marcador ArUco e dos cantos marcados nas duas fotos.
- **Balança no Wokwi:** o envio depende do Wi-Fi do simulador e de acesso à API por HTTPS.
  Em teste com Brave headless, o túnel e a API funcionaram e a balança retornou `rede -1`
  enquanto aguardava o Wi-Fi. Ver [diagnóstico e teste pelo navegador](INTEGRACAO.md#testar-o-túnel-e-a-api-pelo-navegador).
- **OAuth no mobile:** o callback não confere a sessão de quem iniciou a autorização; está prevista
  uma página de confirmação.
- **Agendamento:** o *cron* depende do servidor em execução; a hospedagem precisa manter o processo ligado.
- **Escala:** sincronização e *cron* no mesmo processo da web foram pensados para **uma
  instância** e poucas dezenas de usuários. O banco já é PostgreSQL; para escalar:
  - revisar índices compostos por `userId`;
  - mover a sincronização para uma **fila de *jobs*** com *worker* separado e concorrência controlada
    (hoje o *cron* dispara o sync de todas as contas ao mesmo tempo);
  - guardar o progresso do sync e os limites de tentativa fora da memória;
  - persistir margem/lucro calculados para que filtros e ordenações rodem no banco.
