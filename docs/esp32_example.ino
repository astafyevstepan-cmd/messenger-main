// Пример для ESP32: шлёт показания датчика в чат и принимает команды /on, /off, /status.
// Библиотека (Менеджер библиотек Arduino IDE): ArduinoJson, автор Benoit Blanchon, версия 7.
// Плата: любая ESP32. Светодиод на пине 2 есть на большинстве плат.
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

const char* WIFI_SSID = "ИМЯ_ВАШЕГО_WIFI";
const char* WIFI_PASS = "ПАРОЛЬ_WIFI";
// Адрес сервера БЕЗ слеша в конце. Дома: "http://192.168.1.50:3000", в интернете: "https://chat.example.com"
const String SERVER = "http://192.168.1.50:3000";
// Токен бота: в мессенджере открой «Мои боты», включи HTTP Bot API и скопируй токен
const String TOKEN = "ВАШ_ТОКЕН";

const int LED_PIN = 2;
const int SENSOR_PIN = 34;          // любой аналоговый вход
long lastUpdateId = 0;
long chatId = 0;                    // станет известен, когда ты первый раз напишешь боту
unsigned long lastReport = 0;

WiFiClient plainClient;
WiFiClientSecure secureClient;

String api(const String& method, const String& query = "") {
  String url = SERVER + "/bot" + TOKEN + "/" + method + query;
  HTTPClient http;
  if (SERVER.startsWith("https")) { secureClient.setInsecure(); http.begin(secureClient, url); }
  else                            { http.begin(plainClient, url); }
  http.setTimeout(10000);
  int code = http.GET();
  String body = (code == 200) ? http.getString() : "";
  http.end();
  return body;
}

String urlEncode(const String& s) {   // кодирует пробелы и русский текст для адресной строки
  String out; char buf[4];
  for (size_t i = 0; i < s.length(); i++) {
    uint8_t c = (uint8_t)s[i];
    if (isalnum((unsigned char)c) || c == '-' || c == '_' || c == '.') out += (char)c;
    else { snprintf(buf, sizeof(buf), "%%%02X", c); out += buf; }
  }
  return out;
}

void say(const String& text) {
  if (chatId) api("sendMessage", "?chat_id=" + String(chatId) + "&text=" + urlEncode(text));
}

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print("."); }
  Serial.println("\nWiFi OK");
}

void loop() {
  // 1. Спрашиваем сервер, нет ли новых сообщений
  String body = api("getUpdates", "?timeout=0&offset=" + String(lastUpdateId + 1));
  if (body.length()) {
    JsonDocument doc;
    if (!deserializeJson(doc, body)) {
      for (JsonObject u : doc["result"].as<JsonArray>()) {
        lastUpdateId = u["update_id"];
        chatId = u["message"]["chat"]["id"];
        String text = u["message"]["text"] | "";
        if (text == "/on")          { digitalWrite(LED_PIN, HIGH); say("Светодиод включён"); }
        else if (text == "/off")    { digitalWrite(LED_PIN, LOW);  say("Светодиод выключен"); }
        else if (text == "/status") say("Датчик: " + String(analogRead(SENSOR_PIN)));
        else                        say("Команды: /on /off /status");
      }
    }
  }
  // 2. Раз в минуту сами шлём показания
  if (chatId && millis() - lastReport > 60000) {
    lastReport = millis();
    say("Показания датчика: " + String(analogRead(SENSOR_PIN)));
  }
  delay(3000);
}
