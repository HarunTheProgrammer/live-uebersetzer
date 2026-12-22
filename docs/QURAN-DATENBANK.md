# Qurʾān-Datenbank: Güte mit Bubenheim als Ersatzquelle

Stand: 22.12.2026 · aktive Datenversion: `2026-12-22-full-1`.

## Ergebnis

Die lokale Datenbank `data/quran.sqlite` enthält alle **6.236 arabischen Verse** und für jede Referenz eine ausgewählte deutsche Übersetzung:

| Ausgewählte Quelle | Verse | Ausgabe |
| --- | ---: | --- |
| Förderverein Güte e. V. | 3.427 | Website-Snapshot 22.12.2026 |
| Bubenheim / Nadim Elias, über QuranEnc | 2.809 | german_bubenheim 1.1.6 |
| Gesamt | **6.236** | Keine unübersetzte Referenz |

Zusätzlich bleiben sämtliche 6.236 Bubenheim-Datensätze vorhanden. Güte hat bei überprüfbarer Zuordnung Vorrang. Bubenheim ersetzt fehlende oder nicht sicher zuordenbare Güte-Stellen. Die ältere Pilotversion bleibt unverändert gespeichert.

Der tatsächliche Testlauf `suite-live-1797973924500.json` hat **10/10 Audiofälle** bestanden: acht Güte-, zwei Bubenheim-Zitate. Vier Treffer brauchten den Alif-/Hamza-Abgleich. 114:1 wurde vollständig über zwei Audiofenster zusammengesetzt. Insgesamt 11 Transkriptionsaufrufe, keine freien Übersetzungs- oder Prüfaufrufe für diese Quellenzitate. Ausgabe nach Ende der Audioeinspeisung: **476–733 ms**, insgesamt einschließlich Echtzeit-Audioeinspeisung **3,80–7,28 s**. Dies gilt für diese kurzen Testdateien, nicht pauschal für lange Vorträge.

## Import und Datenqualität

Die Güte-HTML-Quelle enthält 330 Buchseiten. 314 Seiten konnten vollständig anhand der offiziellen Seiten-/Versgrenzen, Listennummern und Surenüberschriften zugeordnet werden. 16 Seiten wurden wegen fehlender Einträge, abweichender Nummerierung oder anderer struktureller Unklarheiten zurückgestellt. Dort wird zunächst Bubenheim verwendet. Seiten und Abweichungen stehen in `data/quran/releases/2026-12-22-full-1/coverage.json`.

`verified` bezeichnet überprüfte Quelltextübernahme und Referenzzuordnung, keine theologische Einzelprüfung. Deutsche Texte werden nicht von einer KI erzeugt oder stilistisch verändert. Fußnotenmarker und Hinweise aus der Güte-Buchseite bleiben erhalten und sind in der Oberfläche aufklappbar. HTML-Abstände werden zu lesbaren Leerzeichen zusammengezogen.

Quellkopien, SHA-256-Prüfsummen für die Dateiintegrität, Abrufdatum, Herausgeber, Versionsnummer, Importbericht und Auswahlzahlen werden mit der Datenfreigabe gespeichert. Pro deutschem Vers bleiben Ausgabe, Version, URL, konkrete Fundstelle, Prüfverfahren und Quellenhinweise verfügbar. Bereits veröffentlichte Zitate behalten ihre ursprüngliche Quellenversion.

## Quellen

- Güte: https://gueteverein.de/neue-deutsche-quranuebersetzung/
- Bubenheim-Metadaten: https://quranenc.com/api/v1/translations/list/de?localization=de
- Bubenheim-Datenbank: https://quranenc.com/downloads/sqlite/german_bubenheim.sqlite
- QuranEnc-Nutzungsbedingungen: https://quranenc.com/de/home/about/usage
- Arabischer Text: Tanzil Simple Clean, https://tanzil.net/download/
- Arabische Lizenz: https://tanzil.net/docs/Text_License
- Seitenzuordnung: https://tanzil.net/res/text/metadata/quran-data.xml

QuranEnc erlaubt Weiterverwendung unter seinen Bedingungen, insbesondere unveränderter Text, Quellen-/Herausgeberangabe, Versionsangabe und Aktualisierung. Änderungsanmerkungen zur Ausgabe sind an den Herausgeber zu richten. Für Güte wird keine pauschale Weiterverbreitungslizenz behauptet. Vollständige Quellen und Datenbanken verbleiben lokal im Git-ignorierten `data/`; Code-Commits veröffentlichen sie nicht.

## Architektur

```mermaid
flowchart TD
  A[Geordnete arabische Mitschrift] --> B{Vollständiger eindeutiger Vers?}
  B -->|Nein| C[Helium übersetzt Vortrag]
  B -->|Ja| D{Güte sicher zugeordnet?}
  D -->|Ja| E[Güte-Quellenzitat]
  D -->|Nein| F[Bubenheim-Quellenzitat]
  C --> G[Kontextprüfung]
  G --> H[Geordnete Veröffentlichung]
  E --> H
  F --> H
```

Der Textabgleich arbeitet lokal, ohne MCP und ohne Internet-Abfrage während des Vortrags. Die ASR-Parallelität bleibt bestehen. Zitate werden vor der KI-Übersetzung ausgesondert und umgehen auch die KI-Umschreibung. Nur normale Vortragsteile werden übersetzt und geprüft. Innerhalb eines gemischten Textauftrags laufen mehrere Vortragsteile nacheinander unter dessen Zeitlimit; unabhängige Textaufträge bleiben parallel.

Erkennung in zwei Stufen:

1. Exakter Wortfolgenabgleich nach Entfernen von Vokal-/Rezitationszeichen, Tatweel und Vereinheitlichung von Alif-Wasla.
2. Zusätzlich Alif-/Hamza-Schreibvarianten `أ / إ / آ / ا`, wenn die gesamte Wortfolge im vollständigen arabischen Korpus eindeutig bleibt. Diese Treffer sind intern als `alif-variant` gekennzeichnet.

Andere Buchstaben werden nicht beliebig gleichgesetzt. Keine unscharfe Ähnlichkeitssuche und keine geratenen Versnummern. Originaltext bleibt unverändert. Die von Tanzil vielen ersten Versen vorangestellte unnummerierte Basmala wird aus dem Suchbereich dieses Verses herausgenommen und separat verarbeitet.

Die Leser sehen die tatsächliche Übersetzungsquelle und Ausgabe, ausdrücklich auch **Bubenheim / Elias · QuranEnc**. Die Aufsicht sieht zusätzlich Fundstelle, Abgleichmodus und arabische Quelle. Eine manuelle Berichtigung entfernt die Kennzeichnung als wortgetreues Quellenzitat; die ursprüngliche Zuordnung bleibt in der Historie. Wiederaufnahme und verspätete KI-Antworten dürfen Quellenzitate nicht verändern.

## Aufbau und Start

Voraussetzungen: Node 24, Python 3; FFmpeg nur für Audio-Testaufnahmen.

```powershell
node pilot/build-quran.mjs
```

Neue Quellenstände benötigen eine neue unveränderliche Versionskennung:

```powershell
node pilot/build-quran.mjs YYYY-MM-DD-full-N
```

Datum durch das tatsächliche Abrufdatum und N durch eine neue Nummer ersetzen. Der Importer speichert einen eigenen Snapshot und schreibt den Freigabevermerk erst bei vollständiger Abdeckung aller 6.236 Verse. Einzelne Quellenimporte sind atomar; eine unvollständige neue Version wird nicht automatisch aktiviert. Den erfolgreichen Stand anschließend in `PILOT_QURAN_VERSION` und gegebenenfalls im lokalen Teststarter auswählen.

Güte-Extraktion: `pilot/guete_corpus.py`. Die ältere `guete_prepare.py` bleibt für einzelne Entwürfe nutzbar. Es werden keine nummerisch unklaren Seiten durch Vermutungen repariert.

Die lokale `.env.pilot.local` ist auf die vollständige Datenversion eingestellt; API-Key und Rollencodes bleiben unverändert. Der Teststarter wählt ebenfalls ausdrücklich diese Version:

```powershell
node pilot/start-parallel.mjs
```

Einen bereits laufenden Server zuerst im eigenen Fenster mit Strg+C beenden. Im Browser neu laden und einen neuen Abschnitt starten. Bestehende veröffentlichte Texte werden nicht nachträglich auf die neue Datenversion umgeschrieben.

Nach UI-Änderungen den separaten Produktionsbuild aktualisieren:

```powershell
$env:PILOT_NEXT_DIST="parallel"
node node_modules/next/dist/bin/next build --webpack
```

Für einen bewusst deaktivierten Qurʾān-Weg `PILOT_QURAN=off` setzen und den allgemeinen Serverstarter verwenden; `start-parallel.mjs` aktiviert die Datenbank ausdrücklich.

## Wiederholbare Tests

Die Suite verwendet feste Alafasy-Aufnahmen von EveryAyah, in PCM16/16 kHz/Mono umgewandelt und in 100-ms-Blöcken in Echtzeit eingespeist. Kein Mikrofon nötig.

| Testvers | Quelle | Ergebnis des Audio-Echtlaufs |
| --- | --- | --- |
| 112:4 | Güte | bestanden, Hamza-Variante |
| 112:3 | Güte | bestanden |
| 112:1 | Güte | bestanden |
| 113:1 | Güte | bestanden, Hamza-Variante |
| 113:3 | Güte | bestanden, Hamza-Variante |
| 113:4 | Güte | bestanden |
| 113:5 | Güte | bestanden |
| 114:1 | Güte | bestanden, Hamza-Variante, zwei Audiofenster |
| 20:25 | Bubenheim | bestanden |
| 20:27 | Bubenheim | bestanden |

```powershell
# Aufnahmen vorbereiten, ohne Google
node pilot/recitation-suite.mjs --prepare
# Texte, Hamza-Varianten und fehlende Wörter prüfen, ohne Google
node pilot/recitation-suite.mjs --text
# Tatsächliche Audiofälle, zwei Testsitzungen gleichzeitig
node pilot/recitation-suite.mjs --live
```

Der Echtlauf nutzt Transcribe 1, die produktive ParallelPipeline, Quellenabgleich und geordnete Ausgabe. Die Test-Sitzungen liegen unabhängig im Arbeitsspeicher; die laufende Anwendungssitzung wird nicht verändert. Mikrofonaufnahme, Browser-Decodierung, WebSocket-Transport und sichtbare Oberfläche werden damit nicht geprüft.

Der Solltext wird nur zur Auswertung verwendet, niemals an ASR übermittelt. Ein Fall besteht nur mit vollständiger übereinstimmender Mitschrift (zulässige Schreibvarianten separat ausgewiesen), genau einem richtigen Quellenzitat und unverändertem deutschen Text. Fehlende Wörter, doppelte Zitate, gehaltene Texte und API-Fehler zählen als Fehler. Bei ersten Versen ist eine tatsächlich mitrezitierte Basmala als separat verarbeiteter Zusatz zulässig.

Berichte: `data/recitation-tests/suite-live-<Zeitstempel>.json`; unabhängiger Abgleich des aktuellen Echtlaufs gegen die Datenbank: `suite-verified.json`. API-Key und Rollencodes werden nicht protokolliert. `suite-text.json` ist ausdrücklich kein Audioerkennungsnachweis. Einzeltest weiterhin: `node pilot/test-recitation.mjs --live` (112:4).

Der tatsächliche Google-Lauf wurde von Harun in seiner PowerShell gestartet und anschließend hier ausgewertet. Die verwaltete Werkzeugumgebung hat zuvor den Google-Zugriff blockiert; dieser wurde nicht umgangen.

## Grenzen und technische Prüfung

Alle 6.236 Verse haben eine Übersetzung. 5.381 erfüllen derzeit die konservativen Bedingungen für automatische Erkennung: vollständig, mindestens vier Wörter, eindeutig im Korpus. Sehr kurze oder mehrfach vorkommende Verse benötigen zusätzlichen Kontext.

Der arabische Puffer kann Verse über Audioblöcke zusammensetzen. Wird ein langer Vers bereits in mehrere Textaufträge zerlegt, erfolgt noch keine nachträgliche Zusammenführung oder Ersetzung veröffentlichter Texte. Insbesondere Teilrezitationen von 2:255 werden nicht eigenmächtig vervollständigt. Der vollständige deutsche Güte-Text zu 2:255 ist vorhanden.

Treffer bestätigen eine Übereinstimmung der Mitschrift mit dem Korpus. Zehn kurze Aufnahmen sind eine erste Funktionsabnahme, kein Qualitätsnachweis für lange Vorträge, Hintergrundgeräusche oder sämtliche Rezitationsstile.

77 Node-Tests und fünf Python-Tests erfolgreich; ESLint und Produktionsbuild einschließlich TypeScript erfolgreich. HTTP/SSE-Vertragstest mit vollständiger Datenbank erfolgreich (Demo-Modus, inklusive Rollen, Moderation und 50 Lesern). SQLite-Integritätsprüfung: ok. Alle ausgewählten Texte haben Quellenangaben. Der frühere Güte-Pilotwortlaut 112:4 ist unverändert.
