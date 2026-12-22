# Lokale Qurʾān-Zitate mit Güte e. V.

Stand: 22.12.2026. Die parallele Pipeline kann geprüfte Übersetzungen aus einer separaten SQLite-Datenbank zitieren. Kein MCP und kein externer Abfragedienst während des Vortrags. Die ASR-Parallelität bleibt unverändert.

## Tatsächlicher Datenstand

- Lokal: `data/quran.sqlite`, mit 6.236 arabischen Versen aus Tanzil Simple Clean und **einem** geprüften deutschen Güte-Vers: 112:4. Das ist ein Funktionspilot, keine vollständige deutsche Ausgabe.
- Deutsche Pilotversion: `2026-12-22-pilot-1`. Der kurze Quellenbeleg ist in `pilot/quran-guete-pilot.json` reproduzierbar festgehalten. Wortlaut und Verszuordnung wurden am offiziellen HTML-Listenpunkt auf Buchseite 604 abgeglichen. Die schließende Anführung gehört zum Original.
- Güte bietet auf https://gueteverein.de/neue-deutsche-quranuebersetzung/ digitale Texte und PDFs an. Die HTML-Seite ist nach Buchseiten gruppiert; daraus folgt keine garantierte Vollständigkeit des gesamten Qurʾān.
- Für den arabischen Abgleich: https://tanzil.net/download/ und https://tanzil.net/docs/Text_License . Originaltext und mitgelieferter Lizenzhinweis bleiben unverändert in der lokalen Quelldatei bzw. Datenbank. Nur der getrennte Suchindex wird normalisiert. Attribution/Link im Quellenhinweis der Aufsicht.
- Die Datenbank und vollständigen Quelldateien liegen im ignorierten Verzeichnis `data/`, nicht im öffentlichen Git-Repository. Für eine Veröffentlichung eines umfassenden Güte-Datensatzes ist eine entsprechende Nutzungserlaubnis zu klären; freier PDF-Download belegt diese nicht automatisch.

## Ablauf

```mermaid
flowchart TD
  A[Geordnete arabische Mitschrift] --> B{Vollständiger eindeutiger Vers?}
  B -->|Nein| C[Helium übersetzt und prüft]
  B -->|Ja| D{Geprüfter Güte-Text vorhanden?}
  D -->|Ja| E[Unverändertes Quellenzitat]
  D -->|Nein| F[Stelle für Aufsicht zurückhalten]
  C --> G[Geordnete Leseranzeige]
  E --> G
  F --> H[Manuell klären]
```

Der Suchbestand umfasst alle arabischen Verse, auch wenn erst wenige deutsche Texte vorliegen. Eine vollständige Passage wird nur bei mindestens vier Wörtern und eindeutiger Zuordnung erkannt. Die Suche prüft Mehrfachvorkommen auch innerhalb anderer Verse. Diakritika, Tatweel und Alif-Wasla werden für den Abgleich normalisiert; lexikalische Unterschiede wie Hamza/Ta-Marbuta bleiben bestehen. Keine unscharfe Ähnlichkeit, keine von Helium erfundene Versnummer.

Tanzil stellt vielen ersten Versen die unnummerierte Basmala voran. Diese wird ausschließlich aus dem Suchbereich dieses Verses herausgenommen, damit sie beim Zitieren nicht versehentlich als mitübersetzt gilt. Der gespeicherte Originaltext bleibt erhalten; eine separat gesprochene Basmala wird separat verarbeitet.

Gemischte Texte werden in Vortrag und Zitat zerlegt. Nur Vortragsteile gehen an Helium. Mehrere Vortragsteile innerhalb eines Textauftrags laufen nacheinander unter dessen bestehendem Zeitlimit; verschiedene Textaufträge bleiben parallel. Reine Zitate benötigen keinen Übersetzungs- oder Prüfrequest. Das ist kein gemessener Beleg für eine bestimmte End-to-End-Latenz.

Zitate tragen Sure, Vers, Ausgabe, Version und Quellenlink bis in die Leseransicht. Die Datenbankversion ist beim Serverstart fest gewählt; Änderungen werden als neue Version importiert. Erneute Verarbeitung darf vorhandene Zitate nicht umschreiben. Manuelle Berichtigung entfernt die Kennzeichnung als wortgetreues Quellenzitat, die ursprüngliche Zuordnung bleibt in der internen Historie.

## Import

Node 24 (wie für den bestehenden Pilot) und für die optionale HTML-Vorbereitung Python 3 erforderlich.

1. Arabischen Text bei Tanzil als **Simple Clean / Text with aya numbers** herunterladen, inklusive Lizenzhinweis; lokal z. B. `data/quran/tanzil-simple-clean.txt`.
2. Korpus importieren, danach deutsche Datensätze:

```powershell
node pilot/quran-import.mjs arabic data/quran/tanzil-simple-clean.txt
node pilot/quran-import.mjs translations pilot/quran-guete-pilot.json
node pilot/quran-import.mjs status 2026-12-22-pilot-1
```

Ein Import ist atomar. Eine bereits gespeicherte Version lässt sich nicht überschreiben. Gleiche Datensätze können erneut eingelesen werden. Neue Editionen benötigen eine ausdrückliche Erweiterung; es gibt keinen stillen Wechsel auf eine andere Übersetzung.

### Weitere Güte-Texte vorbereiten

Eine lokal gespeicherte HTML-Kopie der offiziellen Seite kann ohne KI in Entwürfe aufgeteilt werden:

```powershell
python pilot/guete_prepare.py data/quran/guete.html data/quran/guete-draft.json --version 2026-12-22-review-1 --retrieved-at 2026-12-22
```

Die Eingabedatei muss tatsächlich an diesem Datum abgerufen worden sein. Das Skript überschreibt keine bestehende Ausgabedatei. Es übernimmt nur explizite Surenüberschriften innerhalb derselben Buchseite und HTML-Listennummern. Fortsetzungsseiten ohne eigene Surenüberschrift landen separat unter `unmapped`, nicht als geraten zugeordnete Verse. Bei doppelten Referenzen oder unbekannter Struktur bricht es ab. HTML-Abstände werden zu lesbaren Leerzeichen zusammengezogen; Wortlaut und Fußnotenmarker werden nicht sprachlich bearbeitet.

**Entwürfe sind keine freigegebenen Zitate.** Jeden zu nutzenden Datensatz gegen Quelle prüfen: Sure/Verszählung, deutscher Wortlaut, Klammerzusätze, Fußnotenbezug. Fehlende Fußnotenerklärungen müssen vor Freigabe mitberücksichtigt werden. Für geprüfte Einträge `status` auf `verified` setzen und `verifiedBy` sowie `verifiedAt` ergänzen. Ungeprüfte Einträge bleiben `draft`. Neue geprüfte Gesamtversion importieren und über `PILOT_QURAN_VERSION` auswählen; Versionen werden nicht automatisch zusammengeführt.

Das JSON-Format zeigt `pilot/quran-guete-pilot.json`. Ein Datensatz benötigt `surah`, `ayah`, `de`, `sourceUrl`, `sourceLocator`, `retrievedAt`, `status`; geprüfte zusätzlich `verifiedBy`, `verifiedAt`. Der Import prüft Referenzexistenz, Pflichtfelder, erlaubte Quellendomain und Versionskonflikte, aber keine inhaltliche Übersetzungsrichtigkeit.

Ein Lesetest der offiziellen HTML-Seite am 22.12.2026 ergab 983 zuordenbare Entwurfsreferenzen und 2.599 Listenpunkte ohne explizite Surenüberschrift auf derselben Seite. Diese Zahlen sind keine Freigabe und kein Vollständigkeitsnachweis. Der umfangreiche deutsche Seiteninhalt wurde bei dieser Strukturprobe nicht als Datensatz gespeichert oder veröffentlicht.

## Lokaler Live-Test

Die Funktion bleibt standardmäßig aus. Der laufende Server wurde nicht beendet und `.env.pilot.local` nicht verändert. Für einen bewussten Test in Haruns eigener PowerShell:

```powershell
$env:PILOT_QURAN="on"
$env:PILOT_QURAN_VERSION="2026-12-22-pilot-1"
node pilot/start-parallel.mjs
```

Vorher den alten Server im eigenen Fenster mit Strg+C beenden. Im Browser neu laden und einen **neuen Abschnitt** starten. Testvers vollständig: `ولم يكن له كفوا أحد` (112:4). Erwartung: originaler Güte-Wortlaut mit Quellenzeile, kein Helium-Aufruf für diesen Vers. Bei schlechter ASR-Erkennung kann der exakte Abgleich ausbleiben.

Bei UI-Änderungen den separaten Produktionsbuild aktualisieren:

```powershell
$env:PILOT_NEXT_DIST="parallel"
node node_modules/next/dist/bin/next build --webpack
```

Zurück zur bisherigen Pipeline: `$env:PILOT_QURAN="off"`, dann Server neu starten.

## Grenzen dieses Standes

- Teilverse werden nicht zu vollständigen Zitaten ergänzt. Die zuvor rezitierte Einleitung von 2:255 ist weder der ganze Vers noch bereits als geprüftes deutsches Teilzitat hinterlegt.
- Der vorhandene arabische Puffer kann einen Vers über mehrere Audioblöcke zusammensetzen. Wird der Vers bereits in mehrere **Textaufträge** zerlegt, erfolgt noch keine nachträgliche Zusammenführung oder Ersetzung veröffentlichter Texte. Dazu brauchen wir eine separate Fragmentzuordnung, ohne bereits gesprochene Teile doppelt auszugeben.
- Ein vollständiger erkannter Vers ohne passenden deutschen Datensatz bleibt für Leser gesperrt; die Aufsicht sieht die fehlende Referenz. Nicht eindeutig erkannte Fragmente laufen durch die bisherige Übersetzung ohne Güte-Quellenbehauptung.
- Treffer sind Belege für eine Übereinstimmung der **Mitschrift**, keine Garantie, dass ASR die Aufnahme richtig gehört hat.
- Automatisierte Tests verwenden synthetische deutsche Texte; ein echter Mikrofon-/Gemini-Live-Test steht aus.

## Prüfung

`node --test pilot/*.test.mjs` prüft zusätzlich Erkennung, Mehrdeutigkeit, fehlende deutsche Quellen, gemischten Vortrag, unveränderliche Zitate, atomaren Import, Moderation, zwei ASR-Fenster und Wiederaufnahme mit geändertem Prüfclient. `python pilot/guete_prepare_test.py` prüft die Entwurfserstellung und Ablehnung unklarer Strukturen.

69 Node-Tests und 2 Python-Tests erfolgreich, ESLint und Produktionsbuild einschließlich TypeScript erfolgreich. Isolierter HTTP/SSE-Vertragstest mit aktivierter Qurʾān-Datenbank erfolgreich (Demo-Modus, keine Google-Aufrufe). Lokale Probe mit echtem arabischem Korpus und Güte 112:4: Indexaufbau ca. 186 ms; Textabgleich plus Durchreichen durch die Prüfkomponente ca. 3 ms, ohne API-Aufruf. Einzelmessung, keine Aussage über Audioerkennung oder gesamte Live-Latenz.
