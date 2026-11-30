#include <ArduinoJson.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <HX711.h>
#include <Preferences.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_crt_bundle.h>
#include <esp_http_client.h>
#include <esp_tls.h>
#include <math.h>
#include <time.h>

constexpr char DEV_ORIGIN[] = ""; // URL HTTPS pública do DEV ou definida por URL= no monitor serial.
constexpr char PROD_ORIGIN[] = "https://app.marketplacehelper.com.br";
constexpr char ROTA_PESO[] = "/api/iot/medidas";
constexpr uint32_t LIMITE_REDE_MS = 15000;
constexpr int LIMITE_HTTPS_MS = 15000;
constexpr time_t RELOGIO_MINIMO = 1700000000;
constexpr int TARA = 25, MODO = 26, ENVIAR = 27, VERDE = 18, AMARELO = 19, VERMELHO = 23, BUZZER = 32;
constexpr float MIN_KG = 0.020f, MAX_KG = 10.0f, TOLERANCIA = 0.005f;

struct Botao {
  int pin;
  int nivel = HIGH;
  int amostra = HIGH;
  uint32_t mudouEm = 0;

  bool pressionado(uint32_t agora) {
    int novoNivel = digitalRead(pin);
    if (novoNivel != amostra) {
      amostra = novoNivel;
      mudouEm = agora;
    }
    if (nivel == amostra || agora - mudouEm < 25) return false;
    nivel = amostra;
    return nivel == LOW;
  }
};

struct Pesagem {
  float kg;
  char sku[151];
  char token[385];
  char url[221];
};

Adafruit_SSD1306 visor(128, 64, &Wire, -1);
HX711 scale;
Botao tara{TARA}, modo{MODO}, enviar{ENVIAR};
QueueHandle_t fila;
QueueHandle_t respostas;
Preferences prefs;
bool dev = true;
bool automatico = false;
bool visorPronto = false;
bool inicializada = false;
bool pendente = false;
bool taraPendente = false;
bool envioSolicitado = false;
bool armada = true;
bool sobrecarga = false;
long zero = 0, offset = 0;
float peso = 0, referencia = 0;
uint32_t estavelDesde = 0, ultimaAmostra = 0, ultimoDesenho = 0;
int ultimoHttp = 0;
String token;
String sku;
String devOrigin;
String comando;

const char* tokenDoAmbiente() {
  return dev ? "token_dev" : "token_prod";
}

const char* skuDoAmbiente() {
  return dev ? "sku_dev" : "sku_prod";
}

const char* origemAtual() {
  return dev ? devOrigin.c_str() : PROD_ORIGIN;
}

bool tokenValido(const String& valor) {
  return valor.length() <= 384 && valor.indexOf('.') > 0 &&
    valor.lastIndexOf('.') > valor.indexOf('.') &&
    strspn(valor.c_str(), "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.") == valor.length();
}

esp_err_t registrarErroHttps(esp_http_client_event_t* evento) {
  if (evento->event_id != HTTP_EVENT_ERROR || !evento->data) return ESP_OK;

  int mbedtls = 0;
  int flags = 0;
  esp_err_t erro = esp_tls_get_and_clear_last_error(
    static_cast<esp_tls_error_handle_t>(evento->data), &mbedtls, &flags);
  if (erro != ESP_OK) {
    Serial.printf("[tls] %s mbedtls=%d flags=0x%x\n", esp_err_to_name(erro), mbedtls, static_cast<unsigned>(flags));
  }
  return ESP_OK;
}

int enviarPeso(const Pesagem& pesagem) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  if (time(nullptr) < RELOGIO_MINIMO) return -2;

  JsonDocument json;
  json["sku"] = pesagem.sku;
  json["pesoKg"] = pesagem.kg;
  String corpo;
  serializeJson(json, corpo);
  String auth = String("Bearer ") + pesagem.token;

  esp_http_client_config_t config{};
  config.url = pesagem.url;
  config.method = HTTP_METHOD_POST;
  config.timeout_ms = LIMITE_HTTPS_MS;
  config.disable_auto_redirect = true;
  config.crt_bundle_attach = esp_crt_bundle_attach;
  config.event_handler = registrarErroHttps;

  esp_http_client_handle_t cliente = esp_http_client_init(&config);
  if (!cliente) return -3;
  esp_http_client_set_header(cliente, "Authorization", auth.c_str());
  esp_http_client_set_header(cliente, "Content-Type", "application/json");
  esp_http_client_set_post_field(cliente, corpo.c_str(), corpo.length());
  uint32_t inicio = millis();
  esp_err_t erro = esp_http_client_perform(cliente);
  int codigo = erro == ESP_OK ? esp_http_client_get_status_code(cliente) : -3;
  if (erro != ESP_OK) {
    Serial.printf("[rede] %s apos %lu ms (%s)\n", esp_err_to_name(erro),
      static_cast<unsigned long>(millis() - inicio), pesagem.url);
  }
  esp_http_client_cleanup(cliente);
  return codigo;
}

void tarefaRede(void*) {
  bool conectou = false;
  bool temPesagem = false;
  Pesagem pesagem;
  uint32_t inicioEspera = 0;
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  Serial.println("[wifi] conectando a Wokwi-GUEST");
  WiFi.begin("Wokwi-GUEST", "", 6);
  for (;;) {
    bool conectado = WiFi.status() == WL_CONNECTED;
    if (conectado && !conectou) {
      Serial.println("[wifi] conectado");
      configTime(0, 0, "time.cloudflare.com", "pool.ntp.org", "time.google.com");
    } else if (!conectado && conectou) {
      Serial.println("[wifi] desconectado; aguardando reconexao");
    }
    conectou = conectado;

    if (!temPesagem) {
      if (xQueueReceive(fila, &pesagem, pdMS_TO_TICKS(200)) != pdTRUE) continue;
      temPesagem = true;
      inicioEspera = millis();
    }
    if ((!conectado || time(nullptr) < RELOGIO_MINIMO) && millis() - inicioEspera < LIMITE_REDE_MS) {
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }

    int codigo = enviarPeso(pesagem);
    Serial.printf("[pesagem] %s %d\n", codigo > 0 ? "HTTP" : "rede", codigo);
    if (codigo == -1) Serial.println("[wifi] sem conexao com Wokwi-GUEST; reinicie a simulacao e confira o gateway");
    if (codigo == -2) Serial.println("[relogio] aguarde a sincronizacao NTP e tente enviar novamente");
    if (codigo == 401) Serial.println("[api] confira o token do ambiente atual");
    if (codigo == 404) Serial.println("[api] confira o SKU e a URL do ambiente atual");
    if (codigo == 502 || codigo == 503 || codigo == 530) {
      Serial.println("[api] confira se o npm run dev e o tunel estao ativos");
    }
    temPesagem = false;
    xQueueOverwrite(respostas, &codigo);
  }
}

void executarComando(String texto) {
  texto.trim();
  if (texto == "ENV") {
    Serial.printf("[env] %s %s\n", dev ? "DEV" : "PROD", origemAtual());
  } else if (texto == "ENV=DEV" || texto == "ENV=PROD") {
    if (pendente) {
      Serial.println("[env] aguarde o envio");
      return;
    }
    bool novoDev = texto == "ENV=DEV";
    if (novoDev == dev) return;
    if (!prefs.putBool("dev", novoDev)) {
      Serial.println("[env] erro ao salvar");
      return;
    }
    dev = novoDev;
    token = prefs.getString(tokenDoAmbiente(), "");
    sku = prefs.getString(skuDoAmbiente(), "");
    automatico = false;
    ultimoHttp = 0;
    Serial.printf("[env] %s %s\n", dev ? "DEV" : "PROD", origemAtual());
  } else if (texto.startsWith("URL=")) {
    if (!dev || pendente) {
      Serial.println("[url] configure em ENV=DEV sem envio em andamento");
      return;
    }
    String origem = texto.substring(4);
    while (origem.endsWith("/")) origem.remove(origem.length() - 1);
    if (!origem.startsWith("https://") || origem.length() <= 8 || origem.length() > 200 ||
        origem.indexOf('/', 8) >= 0 || strspn(origem.c_str() + 8,
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-.:") != origem.length() - 8) {
      Serial.println("[url] informe a origem HTTPS publica, sem caminho");
      return;
    }
    if (origem == devOrigin) return;
    if (prefs.isKey(tokenDoAmbiente()) && !prefs.remove(tokenDoAmbiente())) {
      Serial.println("[url] falha ao limpar token da URL anterior");
      return;
    }
    token = "";
    if (!prefs.putString("dev_url", origem)) {
      Serial.println("[url] falha ao salvar");
      return;
    }
    devOrigin = origem;
    Serial.println("[url] salva para DEV; configure o token desta API");
  } else if (texto.startsWith("TOKEN=")) {
    if (pendente || !*origemAtual()) {
      Serial.println("[token] configure a URL do ambiente e aguarde o fim do envio");
      return;
    }
    String novo = texto.substring(6);
    if (!tokenValido(novo) || !prefs.putString(tokenDoAmbiente(), novo)) {
      Serial.println("[token] JWT invalido ou falha ao salvar");
      return;
    }
    token = novo;
    ultimoHttp = 0;
    Serial.println("[token] salvo para o ambiente atual");
  } else if (texto.startsWith("SKU=")) {
    String novo = texto.substring(4);
    novo.trim();
    if (pendente || !novo.length() || novo.length() > 150 || !prefs.putString(skuDoAmbiente(), novo)) {
      Serial.println("[sku] informe o SKU com ate 150 bytes e aguarde o fim do envio");
      return;
    }
    sku = novo;
    ultimoHttp = 0;
    Serial.println("[sku] salvo para o ambiente atual");
  } else if (texto == "AUTO" || texto == "MANUAL") {
    automatico = texto == "AUTO";
  } else if (texto == "TARA") {
    taraPendente = true;
  } else if (texto == "ENVIAR") {
    envioSolicitado = true;
  } else {
    Serial.println("ENV | ENV=DEV | ENV=PROD | URL=<origem DEV> | TOKEN=<jwt> | SKU=<codigo>");
    Serial.println("AUTO | MANUAL | TARA | ENVIAR");
  }
}

void enfileirarPeso() {
  String origem = origemAtual();
  if (!origem.length() || !tokenValido(token) || !sku.length()) {
    Serial.println("[pesagem] configure URL, TOKEN e SKU para o ambiente atual");
    return;
  }
  Pesagem pesagem{};
  pesagem.kg = roundf(peso * 1000) / 1000;
  sku.toCharArray(pesagem.sku, sizeof(pesagem.sku));
  token.toCharArray(pesagem.token, sizeof(pesagem.token));
  String url = origem + ROTA_PESO;
  url.toCharArray(pesagem.url, sizeof(pesagem.url));
  if (xQueueSend(fila, &pesagem, 0) == pdTRUE) {
    pendente = true;
    armada = false;
    ultimoHttp = 0;
  }
}

void setup() {
  Serial.begin(115200);
  if (prefs.begin("mh-scale", false)) {
    dev = prefs.getBool("dev", true);
    devOrigin = prefs.getString("dev_url", DEV_ORIGIN);
    token = prefs.getString(tokenDoAmbiente(), "");
    sku = prefs.getString(skuDoAmbiente(), "");
  }
  Serial.printf("[env] %s %s\n", dev ? "DEV" : "PROD", origemAtual());

  Wire.begin(21, 22);
  visorPronto = visor.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  scale.begin(4, 5);
  for (int p : {TARA, MODO, ENVIAR}) pinMode(p, INPUT_PULLUP);
  for (int p : {VERDE, AMARELO, VERMELHO, BUZZER}) pinMode(p, OUTPUT);
  fila = xQueueCreate(1, sizeof(Pesagem));
  respostas = xQueueCreate(1, sizeof(int));
  if (!fila || !respostas || xTaskCreate(tarefaRede, "rede", 12288, nullptr, 1, nullptr) != pdPASS) {
    Serial.println("[rede] falha ao iniciar");
    while (true) delay(1000);
  }
}

void loop() {
  uint32_t agora = millis();
  for (int i = 0; i < 64 && Serial.available(); i++) {
    char caractere = Serial.read();
    if (caractere == '\n' || caractere == '\r') {
      if (comando.length()) executarComando(comando);
      comando = "";
    } else if (comando.length() < 400) {
      comando += caractere;
    }
  }

  if (tara.pressionado(agora)) taraPendente = true;
  if (modo.pressionado(agora)) automatico = !automatico;
  bool envioManual = enviar.pressionado(agora) || envioSolicitado;
  envioSolicitado = false;
  if (scale.is_ready()) {
    long raw = scale.read();
    ultimaAmostra = agora;
    if (!inicializada) {
      offset = zero = raw;
      inicializada = true;
    }
    sobrecarga = (raw - zero) / 420.0f > MAX_KG + TOLERANCIA;
    if (taraPendente && !sobrecarga) {
      offset = raw;
      peso = referencia = 0;
      estavelDesde = agora;
    }
    taraPendente = false;
    float atual = (raw - offset) / 420.0f;
    peso += 0.65f * (atual - peso);
    if (fabsf(atual - peso) > TOLERANCIA || fabsf(peso - referencia) > TOLERANCIA) {
      referencia = peso;
      estavelDesde = agora;
    }
    if (fabsf(peso) < MIN_KG && !pendente) armada = true;
  }

  bool estavel = inicializada && agora - ultimaAmostra < 1000 && agora - estavelDesde >= 900;
  bool pronto = estavel && !sobrecarga && peso >= MIN_KG && peso <= MAX_KG;
  int resposta;
  if (xQueueReceive(respostas, &resposta, 0) == pdTRUE) {
    pendente = false;
    ultimoHttp = resposta;
    if (resposta == 200 || resposta == 201) tone(BUZZER, 2200, 120);
  }
  bool configurada = *origemAtual() && token.length() && sku.length();
  if (envioManual && !pronto) Serial.println("[pesagem] aguarde o peso estabilizar e tente novamente");
  if (pronto && !pendente && (envioManual || (automatico && armada && configurada))) enfileirarPeso();

  digitalWrite(VERDE, pronto && !pendente);
  digitalWrite(AMARELO, pendente);
  digitalWrite(VERMELHO, sobrecarga || ultimoHttp < 0 || ultimoHttp >= 400);
  if (visorPronto && agora - ultimoDesenho >= 100) {
    ultimoDesenho = agora;
    visor.clearDisplay();
    visor.setTextColor(SSD1306_WHITE);
    visor.setTextSize(1);
    visor.setCursor(0, 0);
    visor.printf("%s %s %s", dev ? "DEV" : "PROD", automatico ? "A" : "M",
      WiFi.status() == WL_CONNECTED ? "WiFi OK" : "OFFLINE");
    visor.setCursor(0, 19);
    visor.setTextSize(2);
    visor.printf("%.3f kg", fabsf(peso) < .0005f ? 0 : peso);
    visor.setCursor(0, 54);
    visor.setTextSize(1);
    if (sobrecarga) visor.print("SOBRECARGA");
    else if (pendente) visor.print("Enviando...");
    else if (!configurada) visor.print("Configure URL/TOKEN/SKU");
    else if (ultimoHttp != 0) visor.printf("Envio: %d", ultimoHttp);
    else if (pronto && !automatico) visor.print("Estavel: ENVIAR");
    else visor.print(pronto ? "Estavel" : "Aguardando peso");
    visor.display();
  }
  delay(1);
}
