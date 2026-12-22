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
Echtzeit-Wartepausen. Deshalb ist dies ein Qualitäts- und Vollständigkeitstest,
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
