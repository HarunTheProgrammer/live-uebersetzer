# Prüfliste und Abnahme des Piloten

Stand: 21. Dezember 2026. **Technische Demo, noch keine Freigabe für Teilnehmerbetrieb.**

## Durchgeführte Prüfungen

- 32 automatisierte Tests für Rollen, Versionen, doppelte Befehle, Sperren,
  Wiederfreigabe der letzten Berichtigung, Stopp, späte Pakete, Prozessneustart,
  Transaktionsfehler, exklusive Datenbanknutzung, PCM-Format und Gemini-Nachrichtenverarbeitung mit Testsocket.
- Zusätzliche Abschlussfälle: verspätete Sätze nach mehr als fünf Sekunden,
  verlängerter Nachlauf bei weiterer Ausgabe, 45-Sekunden-Grenze, letzte kurze
  Audioblöcke, gesperrte Resttexte, Satzende vor Anführungszeichen und Diagnosewerte.
- Lokaler Mikrofontest: unveränderte PCM-Samples im WAV-Format, acht Sekunden
  ohne Backend-Verbindung, Abbruch, ausstehende Berechtigung und Audioausfall.
  Die tatsächliche Razer-Aufnahmequalität muss anschließend durch Anhören geprüft werden.
- Verstärkung und WAV-Wiedergabe: Original bleibt unverändert, PCM16-Wertebereich,
  Formatprüfung, zeitlich verteilte Pakete, Bestätigung des Tonendes und Stopp.
  Ein echter Gemini-Vergleich desselben Tons mit 0 und +12 dB steht noch aus.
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
   prüfen. Nach Pause mindestens 15 Sekunden Nachlauf abwarten; weitere Ausgabe
   verlängert ihn bis maximal 45 Sekunden. Diagnose für Audio, Arabisch, Deutsch
   und Bestätigung des letzten Audioblocks vergleichen. Gesperrte Restzeilen in
   der Aufsicht prüfen. Die Ruhephase beweist keine vollständige Übersetzung.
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
