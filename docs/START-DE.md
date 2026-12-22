# Heidelberg-Pilot starten

## Voraussetzungen und erste Probe

Node.js 24 LTS, ein aktueller Browser und ein einzelner Serverprozess. Für die Demo
sind weder Docker noch LiveKit noch ein Gemini-Schlüssel erforderlich.

```powershell
npm ci
npm run pilot:setup
npm run dev
```

`pilot:setup` erzeugt `.env.pilot.local` mit zufälligen, voneinander verschiedenen
Codes. Eine vorhandene Datei wird nicht überschrieben. Geheimnisse stehen weder
im Quellcode noch im Browser-Bundle. Daten liegen lokal unter `data/pilot.sqlite`.
Beide Orte sind von Git ausgeschlossen.

| Ansicht | URL lokal | Zugang aus `.env.pilot.local` |
|---|---|---|
| Mitlesen | http://localhost:3000/ | `READER_CODE` |
| Aufsicht | http://localhost:3000/mod | `MODERATOR_PASSWORD` |
| Regie | http://localhost:3000/admin | `DIRECTOR_PASSWORD` |

Die drei Rollen haben getrennte Cookies und funktionieren auch in verschiedenen
Tabs desselben Browsers. Im Pilot sind es gemeinsame Codes je Rolle, keine
persönlichen Benutzerkonten. Nur vertrauenswürdige Teammitglieder erhalten die
beiden Bediencodes. Anmeldung gilt für zwei Stunden; ein Serverneustart beendet
alle Anmeldungen. Eine abgelaufene Sendeberechtigung beendet den Übersetzungsstrom.

1. In der Regie anmelden und **Neuen Abschnitt starten** wählen.
2. Mit **Demo-Satz senden** fiktive Zeilen veröffentlichen. Der dritte Beispielsatz
   enthält absichtlich einen Bedeutungsfehler, um das Eingreifen zu üben.
3. Leseransicht mit dem Lesecode öffnen. Auf einem zweiten Gerät erst nach der
   unten beschriebenen HTTPS-Einrichtung testen.
4. In der Aufsicht eine Zeile sperren. Leser sehen nur „Wird geprüft“.
5. Berichtigen und einen kurzen Grund angeben. Leser erhalten die neue Fassung
   samt Uhrzeit und Sprungmarke. Die falsche Fassung ist nicht in ihrem Datenstand.
6. **Deutsch / Fragerunde** hält die Übertragung an. **Anzeige sofort stoppen**
   leert die Leseransicht. Danach kann nur die Regie ausdrücklich neu starten.

Pause und Fragerunde übertragen zuerst auch den letzten kurzen Audioblock und
warten auf dessen Bestätigung vom Backend. Anschließend wird das Audio-Ende an
Gemini gesendet: mindestens 15 Sekunden Nachlauf, danach Abschluss nach fünf
Sekunden ohne weitere Ausgabe, spätestens nach 45 Sekunden. Diese Ruhephase ist
keine Garantie einer vollständigen Übersetzung. Bereits abgeschlossene Zeilen bleiben lesbar. Ein neuer Abschnitt
beginnt mit einer leeren Anzeige. Gespeicherte Moderationen bleiben in der
Datenbank. Es gibt im Pilot noch keine Archivoberfläche oder Exportfunktion.

## Gemini für eine betreute Probe aktivieren

In `.env.pilot.local` setzen, dann den Server neu starten:

```dotenv
PILOT_ENGINE=gemini
GEMINI_API_KEY=hier_den_eigenen_Schluessel_eintragen
GEMINI_MODEL=gemini-4-live-translate
```

Die Modellverfügbarkeit muss im eigenen Google-Projekt geprüft werden. Der
Adapter folgt der [offiziellen Live-Translate-Dokumentation](https://aistudio.google.com/docs/live-api/live-translate).
Ein abgelehntes Setup oder ein fehlender Schlüssel stoppt den Versuch; es gibt
keinen automatischen Wechsel auf Demotext.

Im Regie-Browser **Eingänge anzeigen** wählen, Gerät und Kanal bewusst auswählen
und dann einen Abschnitt starten. Angefordert werden unbearbeiteter Eingangston
und ein 16-kHz-Audiokontext. Angezeigte Geräteeinstellungen und Pegel stammen aus
dem Browser. Ein explizit gewähltes, fehlendes Gerät wird nicht still ersetzt.
Der Browser resampelt zum Audiokontext, ein AudioWorklet sendet 100-ms-Blöcke als
PCM16 Little Endian, mono, 16 kHz. Rohes Audio wird nicht gespeichert.

Vor einer Live-Probe lässt sich der gewählte Eingang mit **Mikrofon testen (8 s)**
prüfen. Sobald „Jetzt sprechen“ erscheint, einen kurzen arabischen Ausschnitt
sprechen und anschließend die Aufnahme anhören. Der Test verwendet dieselben
PCM-Samples wie der Live-Audioweg, öffnet aber keine Verbindung zu Gemini. Die
Aufnahme bleibt nur im Tab bis zum nächsten Test oder Neuladen. Über die
Audiosteuerung kann sie vorher als WAV gespeichert und später mit „Gespeicherte
Testaufnahme laden“ wieder importiert werden. Angezeigt werden
der tatsächlich geöffnete Eingang, die vom Browser gemeldeten Filter sowie Pegel
und Samples nahe Vollaussteuerung. Zusätzliche Razer-/Windows-Treiberfilter sind
damit nicht überprüft. Gute Pegelwerte allein garantieren keine verständliche
Aufnahme. Bei fehlenden Wörtern zunächst den Audioeingang prüfen; bei klarer
Aufnahme anschließend Übertragung und Modell mit demselben Ausschnitt vergleichen.

Die Regie bietet eine Verstärkung von 0, +6, +12 oder +18 dB; voreingestellt sind
0 dB. Im ersten Vergleich desselben Razer-Ausschnitts verbesserte +12 dB die
Erkennung nicht (siehe ABNAHME-PILOT.md). Vor dem Live-Betrieb den Pegel prüfen:
Verstärkung erhöht auch Rauschen und kann übersteuern. Eine Testaufnahme wird
immer vom unveränderten Original aus verstärkt. Vorschau und Gemini-Übertragung
verwenden dieselben PCM-Samples. Bei durch Verstärkung abgeschnittenen Spitzen
bleibt der Sendeknopf gesperrt. Live-Ton wird auf den PCM16-Wertebereich begrenzt;
das verhindert Zahlenüberlauf, aber keine Verzerrung bei zu hoher Verstärkung.

„An Gemini senden“ startet einen neuen Abschnitt, überträgt die gespeicherte
Aufnahme mit 100-ms-Blöcken in Echtzeit und fordert anschließend Pause samt
Nachlauf an. Dabei wird kein Mikrofon geöffnet. Für einen Pegelvergleich dieselbe
Aufnahme zuerst mit 0 dB und anschließend mit +12 dB senden, jeweils bis zum
Nachlaufende warten und die Ergebnisse vor dem nächsten Abschnitt festhalten.
Der Vergleich verbraucht Gemini-Audio-Tokens und ersetzt die aktuelle Leseranzeige.
Importiert werden nur PCM16-WAV-Dateien mit 16 kHz, Mono und maximal 30 Sekunden.

Der Server startet genau eine Gemini-Verbindung pro Abschnitt, unabhängig von
der Leserzahl. Die Modellkonfiguration nutzt eine feste Stimme und
`echoTargetLanguage: false`. Das Modell arbeitet im AUDIO-Modus; erzeugtes Audio
wird verworfen und nicht an Leser verteilt. Diese API-Ausgabe kann trotzdem
Kosten verursachen. Die tatsächliche Nutzung ist im internen Snapshot enthalten.

Deutsche und arabische Transkriptfragmente werden getrennt gesammelt. Stabile
Textzeilen entstehen an Satzzeichen beziehungsweise nach längeren Textstücken;
`turnComplete` wird nicht als Satzende behandelt. Ein unvollständiger Rest nach
dem Nachlauf wird dauerhaft als gesperrte Zeile gesichert. Die Aufsicht kann ihn
mit dem Ton abgleichen und anschließend berichtigen oder freigeben. Arabische
Resttexte bleiben intern erhalten. Ob Fragmentgrenzen, Abkürzungen und das letzte Wort zuverlässig
behandelt werden, muss der Fünf-Minuten-Test am echten Modell zeigen.

Regie und Aufsicht sehen eine **Übertragungsdiagnose**: weitergereichte Audioblöcke,
letzter Pegel über 1 %, Empfangszeiten und Zeichenmengen des arabischen und deutschen
Transkripts sowie noch nicht veröffentlichte Textreste. Ein Audiopegel beweist
keine verständliche Sprache; Empfangszeiten sind keine Sprechzeitpunkte. Bleibt
Deutsch stehen, während Arabisch weiterkommt, liegt der Rückstand hinter der
Audioübertragung. Deutscher Resttext zeigt dagegen bereits empfangenen, noch
nicht als Zeile ausgegebenen Text. Frühere Abschnitte behalten ihre Abschlussberichte;
die letzten fünf sind intern aufklappbar. Leser erhalten diese Diagnosedaten nicht.

Auch bei Verbindungsabbruch und Serverneustart werden empfangene Textreste gesichert.
Vom Modell gar nicht gelieferte Übersetzungen können damit nicht rekonstruiert werden.
Für Tests vor dieser Änderung gibt es keine nachträglichen Diagnosewerte.

`pilot/glossary.json` enthält bewusst ein leeres Glossar. Für freigegebene Begriffe
höchstens 25 Einträge in der Form `{"ar":"...","de":"..."}` ergänzen, `version`
ändern und `approvedBy` ausfüllen. Ohne Freigabevermerk werden nichtleere Glossare
abgewiesen. Alternativ kann `GLOSSARY_FILE` auf eine eigene Datei zeigen. Keine
Quellenrecherche oder weiteren KI-Agenten laufen neben der Übersetzung.

## Betrieb und Zugriff vom Handy

Für den lokalen Produktionsbuild:

```powershell
npm run build
npm start
```

Builds verwenden Webpack, damit auf diesem Windows-Rechner keine
Turbopack-Verzeichnisverknüpfungen benötigt werden. Der eigene Server ist
notwendig; `next start` allein stellt die Pilot-Schnittstellen nicht bereit.

Optional: `docker compose up --build -d`. Die Compose-Datei betreibt nur die App
und bindet die Datenbank in das Volume `pilot-data` ein. Der Docker-Build ist hier
noch nicht praktisch getestet, weil kein erreichbarer Docker-Daemon vorhanden war.

Für Handys eine gemeinsame HTTPS-Domain und einen Reverse Proxy vor **genau einer**
App-Instanz verwenden. `PUBLIC_ORIGIN=https://deine-domain.example` muss exakt zur
Browseradresse passen. Der Proxy muss `/audio` als WebSocket durchreichen und für
`/events` Pufferung deaktivieren sowie lange Verbindungen erlauben. Im Container
lauscht die App auf Port 8080; Compose veröffentlicht Port 3000 nur lokal am Host.
SSE sendet spätestens alle zehn Sekunden einen aktuellen Gesamtstand.

Ein Handy kann nicht auf `localhost` des Entwicklungsrechners zugreifen. Nach
der Bereitstellung reicht der Link zur Leseransicht. Es gibt keinen API-Key pro
Leser und keine zusätzliche Gemini-Sitzung pro Handy.

Dieser Pilot ist **kein mehrinstanzfähiger Dienst**. SQLite, Anmeldungen und
Senderreservierung setzen einen einzigen langlebigen Prozess voraus. Nicht auf
mehrere Replikate verteilen und nicht mit flüchtigem Cloud-Run-Dateisystem
betreiben. Für später sind eine gemeinsame Datenbank, verteilte Sendesperre und
Pub/Sub erforderlich.

Eine exklusive SQLite-Sperre verhindert, dass ein zweiter Prozess dieselbe
Datenbank gleichzeitig öffnet. Zur Sicherung oder externen Auswertung die App
zuerst anhalten; die Sperre wird beim Schließen beziehungsweise Prozessende frei.

Die Datenbank enthält interne arabische Texte, deutsche Fassungen und
Moderationshistorie. Zugriff und Sicherungen auf das Betriebsteam begrenzen.
Aufbewahrungsfrist und Löschverfahren sind vor echtem Seminarbetrieb festzulegen;
eine automatische Löschung ist noch nicht implementiert. Keine `.env`-Dateien
oder Datenbankinhalte veröffentlichen. Bei einer Kopie der laufenden SQLite-Datei
auch WAL berücksichtigen oder die App für die Sicherung sauber anhalten.

## Grenzen dieser Version

- Zehn Minuten Abschnittslimit als Pilot-Voreinstellung (`MAX_SECTION_SECONDS`).
  Danach kontrolliert einen neuen Abschnitt starten; es gibt keinen nahtlosen
  automatischen Sitzungswechsel.
- `goAway`, Audioausfall, Rückstau oder Verbindungsverlust unterbrechen sichtbar.
- Noch keine realen Gemini-Qualitätsmessungen, iOS-/Android-Saalprobe oder
  75-Minuten-Dauerprüfung. Ein lokaler Test mit 50 Verbindungen ersetzt diese nicht.
- Keine Tonausgabe für Leser, keine automatische Bedeutungsprüfung und keine
  automatische Quellenrecherche. Siehe `pilot/future-agents.mjs`.
