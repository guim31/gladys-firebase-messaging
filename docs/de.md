# Firebase Cloud Messaging

Sende Push-Benachrichtigungen aus Gladys an **deine eigenen Apps** (eine
persönliche Begleit-App, eine selbst gebaute Haus-App in Flutter, React Native,
Kotlin oder Swift, eine Web-App) über Firebase Cloud Messaging (FCM), mit der
offiziellen HTTP-v1-API von Google. Eine Szene sendet eine Benachrichtigung
(Titel, Text, Bild, Daten für die App, Priorität) an ein Telefon oder ein
Topic, und Gladys kann dir so auch seine eigenen Nachrichten schicken.

> **Ohne die Hardware entwickelt: Rückmeldungen willkommen.** Diese
> Integration wurde gegen die echten Server von Google getestet (unbekanntes
> Dienstkonto, ungültiges Token), aber ohne echtes Firebase-Projekt und ohne
> Telefon: Das erfolgreiche Senden wurde gegen ein simuliertes FCM getestet,
> das nach der Dokumentation von Google gebaut ist. Wenn etwas nicht wie
> beschrieben funktioniert, sag es im
> [Gladys-Forum](https://community.gladysassistant.com) oder in den
> [Issues](https://github.com/guim31/gladys-firebase-messaging/issues).

## Was du brauchst

- Gladys Assistant 5.2.0 oder neuer, mit Internetzugang.
- Ein **Firebase-Projekt** mit einer App, die FCM-Nachrichten empfängt: Die App
  erhält ein **Registrierungstoken** vom Firebase-SDK (`getToken()`) oder
  abonniert ein **Topic**. Diese Integration liefert die App nicht.
- Einen **Dienstkonto-Schlüssel** dieses Projekts: in der
  [Firebase-Konsole](https://console.firebase.google.com/) unter
  **Projekteinstellungen → Dienstkonten → Neuen privaten Schlüssel
  generieren**. Eine JSON-Datei wird heruntergeladen. Die **Firebase Cloud
  Messaging API (V1)** muss im Projekt aktiviert sein (in neuen Projekten ist
  sie es standardmäßig; siehe **Projekteinstellungen → Cloud Messaging**).

## Einrichtung

Installiere die Integration über **Integrationen → Von GitHub installieren**
mit der Adresse `https://github.com/guim31/gladys-firebase-messaging` und fülle
dann ihre Konfiguration aus:

| Feld               | Was du einträgst                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dienstkonto (JSON) | Den ganzen Inhalt der heruntergeladenen Datei (in einem Texteditor öffnen, alles kopieren, einfügen).                                                                            |
| Empfänger          | Kurze Namen für deine Tokens und Topics: `Telefon = dXk…:APA91b…; Familie = /topics/familie`. Höchstens 20; ein unlesbarer Eintrag wird ignoriert, Widget und Prüfung zeigen es. |
| Standardpriorität  | Normal oder Hoch: Hoch weckt ein Telefon im Energiesparmodus, nutze sie für Dringendes.                                                                                          |
| Tageslimit         | Die meisten Benachrichtigungen in 24 Stunden (standardmäßig 100): schützt vor einer Szene in Schleife.                                                                           |
| Sprache            | Sprache des Titels der Gladys-Nachrichten, des Bildhinweises und der Fehler der Auslöser.                                                                                        |

Das Feld entfernt die Zeilenumbrüche des JSON: Das ist kein Problem, die Datei
bleibt lesbar. Sobald die Konfiguration gespeichert ist, fordert die
Integration bei Google ein Zugriffstoken an: Der Status der Integration wird
rot, mit dem Grund, wenn Google den Schlüssel ablehnt.

Drücke dann auf **Schlüssel und Empfänger prüfen**: Die Integration fordert ein
Token bei Google an und prüft dann jeden Empfänger der Liste per Probelauf (FCM
prüft die Nachricht, niemand wird benachrichtigt, nichts wird gezählt). Die
Antwort listet jeden Empfänger auf: `OK` oder den Grund des Fehlers (ein nicht
mehr registriertes Token, ein Token eines anderen Projekts).

### In deiner App

Zeige in deiner App die Benachrichtigung an (das System übernimmt das, wenn die
App im Hintergrund ist) und lies die Daten:

- `notification.title`, `notification.body`, `notification.image`;
- `data`: die Schlüssel/Wert-Paare der Szene, alle als Text; eine
  Gladys-Nachricht trägt `source = gladys`.

Eine Nachricht mit Daten, aber ohne Titel und Text ist eine **stille
Datennachricht**: Der Code deiner App erhält sie, nichts wird angezeigt. Unter iOS geht sie als Hintergrund-Push raus: iOS weckt die App, wenn ihre Hintergrundbenachrichtigungen an sind, und kann sie bei schwachem Akku verzögern.

## Was Gladys sendet

- **Deine Gladys-Nachrichten** (die Nachrichten deiner Szenen, die Antworten
  von Gladys, seine Systemnachrichten): nur wenn du **Mein Empfänger** in
  deinem Gladys-Profil ausfüllst, im Firebase-Block von „Mein Konto“: ein Name
  aus der Empfängerliste oder das Token deiner App. Auch eine Priorität kann
  gewählt werden. Die Nachricht erscheint mit dem Titel „Gladys“, ihr Markdown
  in einfachen Text umgewandelt; über 4 KB wird sie mit „…“ gekürzt, und ein
  Kamerabild wird durch einen kurzen Hinweis ersetzt (FCM nimmt nur die
  Adresse eines Bildes an).
- **Die Benachrichtigungen der Szenenaktion.**

## Dashboard

Das Widget **Firebase Cloud Messaging** zeigt, ob Google den Schlüssel
akzeptiert (oder welche Einstellung fehlt), die in den letzten 24 Stunden
gesendeten Benachrichtigungen gegenüber dem Tageslimit, die Uhrzeit der
letzten, den letzten Fehler (ein totes Token wird genannt: „Token nicht mehr gültig: Telefon“) und eine Schaltfläche **Empfänger prüfen**, die den Probelauf oben
startet. Die Fehlerzeile und die Schaltfläche lassen sich jeweils in den
Einstellungen des Widgets ausblenden.

## Szenen

### Auslöser

- **Firebase-Benachrichtigung nicht gesendet**: Eine Benachrichtigung einer
  Szene oder von Gladys konnte nicht gesendet werden. Filter: der Grund
  (Konfiguration unvollständig, Dienstkonto abgelehnt, Token nicht mehr
  registriert, Empfänger abgelehnt, Nachricht abgelehnt, Tageslimit erreicht,
  zu viele Nachrichten für FCM, Google nicht verfügbar, keine Antwort von FCM)
  und wer sie gesendet hat. Variablen: `reason`, `origin`, `recipient`,
  `error`. Höchstens einmal pro Grund alle 15 Minuten, damit eine Szene, die
  darauf antwortet, keine Schleife bildet.
- **Firebase-Tageslimit erreicht**: Die Benachrichtigungen der letzten
  24 Stunden haben das Limit der Konfiguration erreicht. Einmal, bis die Zahl
  wieder sinkt. Variable: `limit`.

### Aktionen

**Firebase-Benachrichtigung senden**: der Empfänger (ein Name aus der Liste,
ein Token oder `/topics/name`), der Titel, der Text, ein Bild
(`https://`-Adresse, nur mit Titel oder Text angezeigt), Daten für die App (`tuer=garage; zustand=offen` oder ein
JSON-Objekt) und die Priorität (leer: die der Konfiguration). Variablen der
Szene sind erlaubt. Ein Fehler erscheint rot mit dem Grund; nur diese Aktion schlägt fehl, der Rest der Szene läuft weiter.

### Szenenideen

- Wenn es klingelt, „Jemand an der Tür“ mit der Priorität Hoch senden.
- Nachts eine stille Datennachricht `bildschirm=aus` an das Wand-Tablet
  senden: Deine App schaltet den Bildschirm aus.
- Mit **Firebase-Benachrichtigung nicht gesendet** und dem Grund „Token nicht
  mehr registriert“ dir eine Gladys-Nachricht über einen anderen Kanal
  schicken: Die App wurde neu installiert und ihr neues Token muss kopiert
  werden.

## Fehlerbehebung

- **„Google lehnt das Dienstkonto ab“**: Der Schlüssel wurde in der Konsole
  gelöscht oder das Dienstkonto entfernt. Erzeuge einen neuen Schlüssel und
  füge ihn ein.
- **„Die Uhr des Gladys-Rechners geht falsch“**: Google lehnt eine signierte
  Anfrage ab, die um mehr als einige Minuten abweicht. Stelle die Uhr des
  Rechners (NTP).
- **„Die Firebase-Cloud-Messaging-API ist deaktiviert“**: Aktiviere die
  **Firebase Cloud Messaging API** in der Google-Cloud-Konsole des Projekts.
- **„Das Token von … ist nicht mehr registriert“**: Die App wurde deinstalliert,
  neu installiert oder ihre Daten gelöscht; ihr Token hat sich geändert.
  Kopiere das neue Token der App in die Empfängerliste.
- **„Das Token von … gehört zu einem anderen Firebase-Projekt“**: Dienstkonto
  und App gehören nicht zum selben Projekt.
- **Gesendet, aber auf dem Telefon erscheint nichts**: Ist die App im
  Vordergrund, zeigt das System die Benachrichtigung nicht an: Das muss deine
  App tun. Prüfe, dass die App die Benachrichtigungsberechtigung anfordert
  (Android 13+, iOS).
- **„Keine Antwort von FCM“**: Die Anfrage ist raus, aber keine Antwort kam
  zurück. Die Benachrichtigung ist vielleicht angekommen und wird nicht erneut
  gesendet.

## Grenzen

- Benachrichtigungen laufen über die Server von Google: Internet ist nötig, und
  sie sind nicht Ende-zu-Ende-verschlüsselt. Schicke keine Geheimnisse darin.
- Höchstens 4 KB Titel, Text und Daten pro Nachricht; das Bild muss eine
  öffentliche Adresse sein. FCM ist kostenlos; Google begrenzt ein einzelnes
  Gerät auf etwa 240 Nachrichten pro Minute und ein Projekt auf 600.000 pro
  Minute und stuft die Priorität Hoch von Apps herab, die viele nie angezeigte
  Nachrichten mit hoher Priorität senden (Android).
- Ein Empfänger pro Benachrichtigung (ein Topic erreicht alle Abonnenten);
  Bedingungen auf Topics werden nicht angeboten.
- Nur Senden: Die App kann Gladys über diese Integration nicht antworten.
- Nicht mit Google verbunden. Firebase ist eine Marke von Google LLC.
