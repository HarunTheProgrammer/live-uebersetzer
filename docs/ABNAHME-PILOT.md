# Prüfliste und Abnahme des Piloten

Stand: 22. Dezember 2026. **Technische Demo, noch keine Freigabe für Teilnehmerbetrieb.**

## Durchgeführte Prüfungen

- 57 automatisierte Tests für Rollen, Versionen, doppelte Befehle, Sperren,
  Wiederfreigabe der letzten Berichtigung, Stopp, späte Pakete, Prozessneustart,
  Transaktionsfehler, exklusive Datenbanknutzung, PCM-Format und Gemini-Nachrichtenverarbeitung mit Testsocket.
- Acht neue Fälle für überlappende Audiofenster, Wortzeitstempel und echte
  Wiederholungen, Quelltext-Abgleich, letzten Teilblock, Speicherung vor der
  Übersetzung, Wiederholung ohne doppelte Transkription, Satzrest beim Abschluss,
  verworfene späte Antworten nach Stopp und Sicherung bei Verbindungsabbruch.
- Pause und Fragerunde erhalten einen vorhandenen Fehlerstatus samt Wiederholungsmöglichkeit.
  Beim Neustart wird eine durch die frühere Pause-Logik verdeckte Fehlerwarteschlange wieder sichtbar.
- Zusätzliche Abschlussfälle: verspätete Sätze nach mehr als fünf Sekunden,
  verlängerter Nachlauf bei weiterer Ausgabe, 45-Sekunden-Grenze, letzte kurze
  Audioblöcke, gesperrte Resttexte, Satzende vor Anführungszeichen und Diagnosewerte.
- Lokaler Mikrofontest: unveränderte PCM-Samples im WAV-Format, acht Sekunden
  ohne Backend-Verbindung, Abbruch, ausstehende Berechtigung und Audioausfall.
  Die tatsächliche Razer-Aufnahmequalität muss anschließend durch Anhören geprüft werden.
- Verstärkung und WAV-Wiedergabe: Original bleibt unverändert, PCM16-Wertebereich,
  Formatprüfung, zeitlich verteilte Pakete, Bestätigung des Tonendes und Stopp.
  Echter Gemini-Vergleich desselben Tons mit 0 und +12 dB durchgeführt; siehe unten.
- Produktionsbuild mit Webpack und TypeScript-Prüfung.
- ESLint für den neuen Pilot-Code ohne Befund. Der ungenutzte Upstream-Code
  enthält weiterhin ältere Lint-Befunde; er wurde nicht pauschal umgeschrieben.
- HTTP-/SSE-Integration gegen einen eigenen Produktionsprozess mit temporärer
  Datenbank. Rollen- und Origin-Prüfung, veraltete Bearbeitungen, Reconnect,
  50 gleichzeitige Leser beim Stopp, dauerhaft gespeicherter Stopp nach
  Prozessneustart, expliziter Neustart, Logout und gesperrte Altrouten.
- Browser-Bedienprobe: getrennte Rollen, Demo-Satz, Sperren, Berichtigen,
  Leser-Neuladen, gemeinsame Abschaltung, Schrift-/Ansichtsbedienung und
  Layout bei 390 Pixel Breite. Keine echte iOS-/Android-Hardwareprüfung.

Reproduzieren:

```sh
npm test
npm run typecheck
npm run build
npm run test:integration
npx eslint src/components/Pilot.tsx src/lib/pilot-audio.ts src/app/page.tsx src/app/admin/page.tsx src/app/mod/page.tsx pilot public/pcm-worklet.js
```

Der Integrationstest verwendet standardmäßig Port 3012 und eine temporäre
Datenbank. Er ruft kein Google-Modell auf und verändert nicht die Demo-Datenbank.

## Getrennte Pipeline: echte API-Proben am 22. Dezember 2026

Die folgenden echten API-Messungen betreffen die frühere serielle Variante mit
Gemini 3.8 Flash. Sie sind kein Latenz- oder Qualitätsnachweis für Helium.

Gemini Transcribe 1 und Gemini 3.8 Flash wurden über den neuen Server auf Port
3014 mit eigener Testdatenbank geprüft. Die vorhandene Razer-WAV wurde mit 0 dB
in Echtzeit über den authentifizierten Audio-WebSocket gesendet. Das testet den
gesamten Weg ab PCM, aber noch keine neue Mikrofonaufnahme im Browser.

| Probe | Ergebnis | Abschluss nach Pause |
| --- | --- | --- |
| Original, 8 Sekunden | Alle zwölf arabischen Wörter und beide deutschen Aussagen erhalten | 10,63 s |
| Dreimal derselbe Ausschnitt, 24 Sekunden | Drei Audioaufträge; alle 36 arabischen Wörter in richtiger Reihenfolge, alle drei Wiederholungen vollständig übersetzt | 6,87 s |

Die deutsche Ausgabe der Originalaufnahme war: „Allah – es gibt keinen Gott
außer Ihm, dem Lebendigen, dem Beständigen. Ihn überkommt weder Schlummer noch Schlaf.“
Transkription dauerte 4,00 Sekunden, Übersetzung 6,63 Sekunden. Die erste deutsche
Ausgabe erschien 19,44 Sekunden nach Sendebeginn. Beim längeren Durchlauf erschienen
die ersten deutschen Zeilen nach 17,26 Sekunden. Alle Aufträge endeten erfolgreich,
ohne offenen Textrest. Dies sind Einzelmessungen, keine garantierten Latenzen.

Die längere Probe prüft insbesondere Satzreste über Fenstergrenzen sowie echte
Wiederholungen. Sie ersetzt keinen zusammenhängenden Vortrag mit wechselndem Inhalt.
Eine frische Mikrofonprobe und der Fünf-Minuten-Test stehen weiterhin aus.
Rohaufnahme und Ergebnisdateien bleiben lokal unter den ignorierten Datenpfaden.

## Folgeprobe: Rückstau bei laufendem Server

Im anschließend vom Nutzer gestarteten Server erreichte Abschnitt 5 rund 52,1
Sekunden Audio. Der erste Auftrag benötigte 824 ms für Arabisch, aber 10.604 ms
für Deutsch; der zweite benötigte 633 ms für Arabisch und befand sich beim Abbruch
noch in der Übersetzung. Acht Aufträge waren offen. Die Webanwendung blieb erreichbar.
Der gespeicherte Zustand und die Rückstauregel zeigen eine Überlastunterbrechung
der seriellen Pipeline, keinen belegten Prozessabsturz. Die Meldung „Abschnitt 3 ·
Server neu gestartet“ gehört dagegen zum älteren Ausfall der verwalteten Testinstanz.

Ein anschließender Pause-Befehl überschrieb bisher den Fehlerstatus und versteckte
den Wiederholen-Knopf. Dieser Fehler ist korrigiert und durch zwei Regressionstests
abgedeckt. Die Durchsatzgrenze musste durch unabhängige Warteschlangen angegangen
werden; ein anderer ASR-Anbieter allein behebt die blockierende Textübersetzung nicht.

## Parallele Variante und Helium-Prüfung

Die neue Implementierung hat zwei ASR-Plätze und drei Textplätze. Fünfzehn neue
Tests prüfen unter anderem mehrere gleichzeitig offene Modellaufrufe, vertauschte
Antwortreihenfolge, Leserfilter vor Veröffentlichung, exakten arabischen Satzrest,
Stille nach dem letzten Satz, Transaktions-Rollback, Wiederaufnahme ohne erneute
ASR, Wiederaufnahme eines allein verbliebenen Satzrests, Prüfzeitlimit, verspätete
Antwort nach menschlicher Korrektur und strukturierte Helium-Anfragen.

Ein beschleunigter Dauerlauf mit 24 simulierten Textaufträgen war erfolgreich,
obwohl jeder einzelne Textaufruf länger als der Abstand neuer Aufträge dauerte.
Die Ausgabe blieb geordnet und die Warteschlange wurde vollständig geleert.
Das beweist die Entkopplung, keine reale Modellgeschwindigkeit.

Separater Webpack-Produktionsbuild `.next-parallel`, TypeScript und ESLint bestanden.
Der HTTP-/SSE-Vertragstest mit Rollen, Moderation und 50 Lesern wurde gegen diesen
Build erneut erfolgreich ausgeführt. Es wurden dabei keine Google-Aufrufe gemacht.
Echte Helium-Verfügbarkeit, Mikrofonprobe und das Ziel von ungefähr 20 Sekunden
müssen noch am vom Nutzer gestarteten Server gemessen werden. Die ZIP-Ausarbeitung
des Parallelprojekts konnte nicht bereitgestellt werden; nur der Markdown-Plan
wurde vollständig gelesen. Details: [Parallel-Konzept](PARALLEL-KONTEXTPRUEFUNG.md).

## Früherer Live-Adapter: Vergleich mit 0 und +12 dB am 22. Dezember 2026

Eine vom Nutzer freigegebene achtsekündige Mikrofonaufnahme wurde unverändert
und separat mit +12 dB über den laufenden Pilot-Server an Gemini gesendet.
Beide neuen Abschnitte verwendeten denselben PCM16-Mono-Ton mit 16 kHz,
je 80 zeitlich verteilte Pakete und insgesamt 256.000 Audio-Bytes.
Die Eingangsbestätigung erfolgte vor Pause; beide Durchläufe erreichten die
45-Sekunden-Nachlaufgrenze. Das bestätigt die Weiterleitung durch die Anwendung,
nicht die vollständige Verarbeitung oder Erkennung durch Gemini.

| Messung | Original (0 dB) | +12 dB |
| --- | --- | --- |
| Mittlerer Pegel | −45,8 dBFS | −33,8 dBFS |
| Spitzenpegel | −23,8 dBFS | −11,8 dBFS |
| Übersteuerte Samples | 0 | 0 |
| Erstes arabisches Fragment ab Sendebeginn | 2,48 s | 2,52 s |
| Erstes deutsches Fragment ab Sendebeginn | 2,83 s | 2,74 s |
| Arabische Zeichen laut Diagnose | 44 | 41 |
| Deutsche Zeichen laut Diagnose | 87 | 65 |

Die verstärkte Fassung erkannte den Beginn schlechter und ließ in der deutschen
Ausgabe eine im Originaldurchlauf enthaltene zentrale Aussage aus. Beide
deutschen Ausgaben endeten mit demselben unvollständigen Satzanfang, der zur
Prüfung gesperrt gespeichert wurde. Die Zeichenanzahl ist kein Qualitätsmaß;
der Ausgabevergleich zeigt hier keinen Nutzen der Verstärkung. Ein einzelnes
Testpaar beweist weder einen allgemeinen Pegel-Effekt noch dessen Abwesenheit.

Standard bleibt deshalb 0 dB; +6, +12 und +18 dB bleiben zum gezielten Testen
wählbar. Rohaufnahme und detaillierte Ergebnisse bleiben lokal außerhalb der
versionierten Projektdateien. Ein längerer Vergleich mit überprüfter Referenz
und wiederholten Durchläufen steht weiter aus. Der Audiotest verwendet den
Backend-Live-Weg, prüft aber keine erneute Mikrofonaufnahme im Browser.

## Nächster Meilenstein: fünf Minuten freigegebener Ton

1. Eigenen API-Key und Modellzugang eintragen. Freigegebenen Übungstext und
   tatsächlichen Mikrofon-/Mischpulteingang vorbereiten; Aufsicht anwesend.
2. Setupbestätigung, Gerät, Kanal, Pegel und wirklich gesendetes PCM prüfen.
3. Fragmente beider Transkriptkanäle, Zeitversatz, Satzgrenzen, Abkürzungen und
   Wiederholungen untersuchen. Anonymisierte Modellantworten als Fixtures sichern.
4. Verneinungen, Zahlen, Bedingungen und Teilzitate gegen das Original prüfen.
   Beispielsatz: „لم نحدّد الموعد بعد.“ Die Verneinung muss erhalten bleiben.
5. Sperren, Leser trennen, berichtigen und erneut verbinden. Nur die aktuelle
   Lesefassung darf erscheinen. Zwei parallele Bearbeitungen provozieren.
6. Zum Dolmetscher wechseln, mindestens zwei Minuten pausieren und einen neuen
   Abschnitt beginnen. Letztes Wort vor der Pause und erste zehn Sekunden danach
   prüfen. Nach Pause warten, bis alle Aufträge abgeschlossen sind; bei Fehlern
   den gespeicherten Auftrag erneut verarbeiten. Diagnose für Audio, Arabisch, Deutsch
   und Bestätigung des letzten Audioblocks vergleichen. Gesperrte Restzeilen in
   der Aufsicht prüfen. Eine leere Warteschlange beweist keine korrekte Erkennung
   aller gesprochenen Wörter. Der alte Nachlauf von 15 bis 45 Sekunden gilt nur
   bei ausdrücklich gewähltem `legacy-live`.
7. Regie-Tab schließen, Netz verlieren, Modellabbruch und Stopp testen. Kein
   Weiterlaufen ohne Sender. Nutzungswerte und tatsächliche Verzögerung festhalten.

## Danach offen

- Messungen auf echten iOS-/Android-Geräten im Saalnetz; WLAN/Mobilfunkwechsel,
  Bildschirmsperre, Browsercache und Wiederverbindung nach Unterbrechungen.
- 75 Minuten Betrieb mit etwa 50 Lesern und mehreren Sprecherwechseln.
- Fachliche Gegenproben pro Lehrer samt freigegebenem Glossar und Zitaten.
- Anforderung aus der Übergabe: Median höchstens fünf Sekunden, mindestens
  27 von 30 Aussagen je Lehrer binnen acht Sekunden. Das ist noch kein Messwert.
- HTTPS-Deployment, Proxy-Konfiguration, Datensicherung, Speicherfrist und
  organisatorische Freigaben festlegen. Docker-Ausführung praktisch prüfen.

Bei kritischen Sinnfehlern, unwirksamer Sperre oder unzuverlässiger Abschaltung
bleibt die Teilnehmeranzeige aus. Der Pilot kann weiter mit fiktiven Daten
erprobt werden. Mündliche Übersetzung bleibt der vorgesehene Rückfallweg.
