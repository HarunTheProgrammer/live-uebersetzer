# Vollständige Aufnahme als Prüffassung

Der Dateitest verwendet dieselben überlappenden Audiofenster, die parallele
ASR-/Textverarbeitung, Sprachzuordnung und Qurʾān-Quellen wie der Textpilot.
Er verarbeitet auch längere M4A-/MP3-/WAV-Dateien. Der laufende Live-Server
und seine Datenbank werden nicht verändert. Mikrofon und Browser sind für
diesen Test nicht beteiligt.

## Vorbereiten – ohne API-Aufruf

Im Projektverzeichnis:

```powershell
node pilot/test-recording.mjs --prepare "C:\Pfad\Aufnahme.m4a"
```

FFmpeg dekodiert die erste Audiospur zu PCM16 Mono 16 kHz, ohne automatische
Lautstärkeanhebung. Die Originaldatei bleibt unverändert. Der Testordner unter
`data/recording-tests/` erhält eine eigene SQLite-Datenbank mit allen
Audiofenstern und eine `manifest.json` mit Dateiname, SHA-256, Pegelwerten,
Dauer und Quellen-Datenbankversion. Mehr als zwei Stunden und digitale
Stille werden abgewiesen. Die Vorbereitung gibt den konkreten Startbefehl aus.

## Verarbeiten – in der eigenen PowerShell

```powershell
node pilot/test-recording.mjs --run "data/recording-tests/recording-…"
```

Dieser Schritt nutzt den vorhandenen API-Key aus `.env.pilot.local` und
verursacht API-Nutzung. Sprachhinweise sind Arabisch und Deutsch; deutsche
Originalrede wird nicht erneut übersetzt. Die Kontextprüfung ist eingeschaltet.
Die übersetzungsbezogenen Modelle und Parallelitätsgrenzen stammen wie in
der Pipeline aus der Konfiguration beziehungsweise ihren Standardwerten.

Die Dateiaufträge werden mit begrenzter Parallelität verarbeitet, ohne
Echtzeit-Wartepausen. Pro Modell liegen mindestens zwei Sekunden zwischen
Anfragestarts. Das ist unsere konservative Einstellung, keine zugesicherte
Google-Kontingentgrenze. Nach HTTP 429 werden `Retry-After` und `RetryInfo`
berücksichtigt und eine für alle Arbeiter dieses Clients gemeinsame Wartezeit
mit wachsendem Abstand verwendet. Maximal fünf Versuche pro Anfrage;
anhaltende Kontingent- oder Abrechnungsprobleme beenden den Lauf mit
gespeichertem Zwischenstand. Wartezeiten zählen nicht als Netzwerk-Timeout.
Die Fortschrittsanzeige weist API-Wartezeiten aus.
Deshalb ist dies ein Qualitäts- und Vollständigkeitstest,
kein Nachweis der Live-Latenz. Die Konsole zeigt alle fünf Sekunden den
Fortschritt. Die fertigen Ausgaben erscheinen in ihrer ursprünglichen Reihenfolge.

Bei einem Fehler oder Strg+C denselben `--run`-Befehl erneut ausführen.
Erfolgreiche Transkriptionen und fertige Textaufträge werden nicht doppelt
angefragt oder veröffentlicht. Offene Modellaufrufe müssen gegebenenfalls
wiederholt werden. Nicht verarbeitete Audiofenster unterliegen der bestehenden
24-Stunden-Aufbewahrung; danach gegebenenfalls erneut vorbereiten.

## Ergebnisse für den menschlichen Abgleich

Im Testordner entstehen fortlaufend:

- `result.json`: Originalsegmente, Sprachcodes, Zeitbereiche, deutsche Ausgabe,
  Versquellen, Prüfstatus und technische Vollständigkeit.
- `prueffassung.html`: druckbare Prüffassung mit arabischer Originalschrift,
  deutscher Originalrede, deutscher Übersetzung, Quellen und freien Spalten
  für Korrekturen. Keine lateinische Umschrift.

**„Verarbeitung abgeschlossen“ bedeutet nur, dass alle gespeicherten Aufträge
verarbeitet wurden.** Es beweist weder korrekte Spracherkennung noch, dass jedes
gesprochene Wort erkannt wurde. Unverarbeitete Audiofenster werden ausdrücklich
als Lücken angezeigt; zurückgehaltene Übersetzungen bleiben gekennzeichnet.
Eine arabische Passage und ihre anschließend gesprochene deutsche Erklärung
werden nicht als vermeintliche Doppelung entfernt.

Die Originalsegmente tragen Wortgruppen-Zeitmarken. Die deutsche Ausgabe
trägt den Zeitbereich ihres Textauftrags; das sind keine exakt ausgerichteten
Untertitelzeiten. Auch in einer technisch vollständigen Fassung muss der
Prüfer mit der Aufnahme vergleichen.

Die Aufnahme, Testdatenbank und Ergebnisse sind private lokale Testdaten
unter dem bereits von Git ausgeschlossenen `data/`-Verzeichnis. Sie werden
nicht mit dem Quellcode veröffentlicht.

## Alte Mitschrift mit korrigierter Verarbeitung verwenden

```powershell
node pilot/repair-recording.mjs "ALTER_TESTORDNER" "NEUER_TESTORDNER"
node pilot/test-recording.mjs --run "NEUER_TESTORDNER"
```

Die Reparatur arbeitet ausschließlich auf einer neuen SQLite-Kopie. Ein noch
aktiver Ausgangstest wird abgewiesen. Vorhandene ASR-Texte und Wortzeiten
bleiben erhalten, nicht transkribierte Audiofenster bleiben für den Lauf
gespeichert. Nur die abgeleiteten Textaufträge, Zuordnungen und Anzeigen
werden im neuen Teststand neu aufgebaut. Der alte Test bleibt unverändert.
Die Reparatur ruft keine API auf. Bereits bezahlte erfolgreiche ASR-Aufrufe
werden beim anschließenden Lauf nicht wiederholt.

Referenz zum Umgang mit Limits: [Google: Retry strategy](https://docs.cloud.google.com/gemini/platform/models/retry-strategy).
