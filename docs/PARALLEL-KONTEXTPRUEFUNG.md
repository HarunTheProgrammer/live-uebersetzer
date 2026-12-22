# Parallele Übersetzung und Kontextprüfung

Stand: 22. Dezember 2026. Implementierter Pilot, noch keine fachliche Live-Abnahme
mit Helium. Ziel sind ungefähr 20 Sekunden bis zur ersten sichtbaren Fassung;
das ist keine garantierte Frist. Die tatsächliche Laufzeit enthält Aufnahmefenster,
Satzbildung, Wartezeiten, Modellaufrufe und das Warten auf vorherige Texte.

## Bezug zum Parallelprojekt

Gelesen wurde `2026-12-22-plan-heidelberg-live.md`. Die dort genannten 425 Tests,
14-Sekunden-Prüfzeiten und Dateien wie `server/second.mjs` gehören zu einem anderen
Projektstand und sind keine Messwerte dieses Forks. Das zugehörige ZIP konnte vom
Dateiwerkzeug nicht bereitgestellt werden; sein Inhalt ist nicht geprüft oder übernommen.

Übernommen sind die serverseitige Grenze vor Veröffentlichung, ausdrücklich
aktivierte Automatik, menschliche Entscheidung bei Unsicherheit und der Schutz
vor verspäteten KI-Änderungen. Abweichend vom empfohlenen Hinweismodus dieses Plans
hat Harun hier automatische Kontextüberarbeitung vor der ersten Anzeige gewünscht.
Der lokale Teststarter aktiviert sie deshalb ausdrücklich. Es gibt keinen
zusätzlichen festen Sechs-Sekunden-Puffer: Dieser würde die Modellwartezeit noch
verlängern. Die Leser erhalten erst den abgeschlossenen, geordneten Ergebnisstand.

## Ablauf

```mermaid
flowchart TD
  A["Mikrofon und PCM-Puffer"] --> B["Gesicherte Audioaufträge"]
  B --> C["Transcribe 1: bis zu 2 Aufrufe"]
  C --> D["Arabisch in Audio-Reihenfolge speichern"]
  D --> E["Satzreste zusammenführen und Textaufträge speichern"]
  E --> F["Bis zu 3 Textaufträge gleichzeitig"]
  F --> G["Helium: deutsche Übersetzung"]
  G --> H["Helium: Plausibilität und Kontext"]
  H --> I{"Ergebnis der Prüfung"}
  I -->|"pass oder rewrite"| J["Aktuelle deutsche Fassung"]
  I -->|"unsicher oder Zeitlimit"| K["Text intern, Leser sehen Wird geprüft"]
  J --> O["Freigabereihenfolge im Server"]
  K --> O
  O --> L["Leser per SSE"]
  M["Menschliche Aufsicht"] -->|"berichtigen oder freigeben"| O
```

Die zwei ASR-Plätze sind unabhängig von den drei Textplätzen. Innerhalb eines
Textauftrags folgt die Prüfung auf seine Übersetzung; verschiedene Textaufträge
überlappen. Ein langsamer erster Auftrag kann die Veröffentlichung späterer
Ergebnisse verzögern, blockiert aber deren Berechnung nicht. Alle Plätze sind
begrenzt; es werden keine unbegrenzten parallelen Anfragen erzeugt.

## Audio, Satzbildung und Kontext

- Audiofenster von ungefähr vier bis sechs Sekunden, zwei Sekunden Überlappung.
  Wort-Endzeiten bestimmen die Übernahmegrenze; echte Wiederholungen werden
  nicht nach Schreibweise entfernt. Unzuverlässige Modellzeitstempel bleiben eine Grenze.
- Erkannte Audiofenster können in beliebiger Reihenfolge fertig werden. Erst
  zusammenhängende Ergebnisse werden der arabischen Mitschrift hinzugefügt.
- Satzzeichen bilden Textgrenzen. Ohne Satzzeichen wird nach ungefähr acht
  Sekunden ab dem Beginn des zurückgehaltenen Bereichs ein Fragment abgegeben;
  die Prüfung erfolgt jeweils beim Eintreffen des nächsten ASR-Ergebnisses.
  Auch leere Ergebnisse während einer Sprechpause lassen diese Frist voranschreiten.
  Große Texte werden ungefähr bei 550 Zeichen an Wortgrenzen geteilt.
- Jeder arabische Quelltext wird genau einem Textauftrag zugeordnet. Die
  Zuordnung, der verbleibende Satzrest und die neuen Aufträge werden gemeinsam
  in einer SQLite-Transaktion gespeichert. Pause schließt auch einen kurzen Rest ab.
- Die Übersetzung bekommt die zwei vorherigen arabischen Textaufträge als Kontext.
  Die Prüfung bekommt zusätzlich den nächsten Text oder Satzrest, soweit er zu
  diesem Zeitpunkt schon vorliegt. Kontext wird nicht erneut übersetzt.
- Draft und Prüfung müssen die arabischen Quellteile unverändert und vollständig
  zuordnen. Das ist eine Strukturprüfung, kein Beweis semantischer Richtigkeit.
  Unvollständige Aussagen bleiben gesperrt.

## Was die KI darf

| Einstellung | Verhalten |
| --- | --- |
| `PILOT_REVIEW=off` | Keine zweite KI-Prüfung; vollständige Übersetzungen werden veröffentlicht |
| `PILOT_REVIEW=suggest` | Überarbeitungen bleiben Hinweise; unsichere oder ausgefallene Prüfungen halten den Text zurück |
| `PILOT_REVIEW=auto` | Plausible Überarbeitungen dürfen die erste Fassung ersetzen, bevor sie Leser erreicht |

Fehlende, leere oder ungültige Werte ergeben **off**. Der Regie wird die wirksame
Einstellung angezeigt. „auto“ ist im lokalen Testprofil bewusst aktiv, in der
allgemeinen Konfigurationsvorlage nicht.

Helium prüft insbesondere Verneinungen, Zahlen, Bedingungen und Zuschreibungen.
Es darf verständlicher formulieren, aber keine Aussage aus dem Kontext hinzufügen,
keine Verse oder Hadithe vervollständigen und keine Quellen oder Ehrenformeln erfinden.
Bei mehrdeutiger Mitschrift muss es Unsicherheit melden. Ein gutes Ergebnis dieses
Modells kann einen gemeinsamen Erkennungsfehler beider KI-Schritte trotzdem übersehen.

Nach Veröffentlichung gibt es keine automatische KI-Überarbeitung. Eine menschliche
Berichtigung oder Freigabe bleibt maßgeblich; späte Antworten werden verworfen.
Interne Vorschläge und ursprüngliche Entwürfe gelangen nicht in Leser-Snapshots.

## Zeitlimits, Ausfälle und Wiederaufnahme

Pro ASR- oder Übersetzungsaufruf gelten standardmäßig 15 Sekunden, höchstens zwei
Versuche. Die Prüfung hat separat sechs Sekunden und einen Versuch. Eine fehlende,
ungültige oder verspätete Prüfantwort führt zu einer gesperrten Zeile, nicht zur
ungeprüften automatischen Veröffentlichung. Andere Aufträge laufen weiter.

ASR-/Übersetzungsfehler stoppen sichtbar mit gespeicherten Aufträgen; bei mehr
als zwölf offenen Audio- oder Textaufträgen wird die Aufnahme kontrolliert beendet.
Die Grenze verhindert unbeschränkt wachsende Verzögerung und Speichernutzung.
Wiederaufnahme verwendet gespeicherte Transkripte, Textaufträge und Entwürfe.
Alte serielle Abschnitte werden mit ihrer bisherigen Logik wiederaufgenommen.

Audio wird im parallelen Weg freigegeben, sobald Mitschrift und ihre Zuordnung
zu Textaufträgen beziehungsweise zum Satzrest dauerhaft gespeichert sind. Bei
noch nicht erfolgreicher ASR bleibt es maximal 24 Stunden im Auftrag. Der offene
RAM-Puffer kann bei einem harten Prozessabsturz weiterhin verloren gehen.
Anzeigen von Zeiten je Textauftrag sind Näherungen anhand der Audiofenster,
keine exakten Wort-Zeitmessungen.

## Lokale Probe starten

Im Projektordner einmal bauen:

```powershell
$env:PILOT_NEXT_DIST='parallel'
node node_modules/next/dist/bin/next build --webpack
```

Der Build liegt separat unter `.next-parallel`. Ein noch laufender Server mit
dem bisherigen `.next` wird dadurch nicht überschrieben.

Den bisherigen Server auf Port 3014 im eigenen PowerShell-Fenster mit Strg+C
beenden, dann im Projektordner starten:

```powershell
node pilot/start-parallel.mjs
```

Dieser ausdrücklich gewählte Teststarter setzt Port 3014, die vorhandene
`data/transcribe-test.sqlite`, `GEMINI_PIPELINE=parallel`, beide Textmodelle auf
`gemini-helium` und `PILOT_REVIEW=auto`. API-Key und Codes werden weiterhin aus
`.env.pilot.local` geladen. Keine Geheimnisse werden ausgegeben.

Regie: http://localhost:3014/admin. Seite vollständig neu laden. Alte offene
Aufträge zuerst erneut verarbeiten oder bewusst über Stopp abschließen. Für die
neue Pipeline einen neuen Abschnitt starten; alte Jobs werden nicht umgedeutet.

Das Modell und strukturierte Ausgabe mit `thinkingLevel=MINIMAL` sind anhand der
[offiziellen Helium-Dokumentation](https://aistudio.google.com/docs/whats-new-gemini-helium)
konfiguriert. Ob das eigene Google-Projekt zugelassen ist und welche Latenz es
erreicht, muss der echte Versuch zeigen. Die Netzwerksperre der verwalteten
Werkzeugumgebung erlaubt hier keinen erneuten echten Google-Test.

## Abnahme

Optionaler lokaler Qurʾān-Zitatweg: [QURAN-DATENBANK.md](QURAN-DATENBANK.md).
Quellenzitate werden vor der KI-Übersetzung ausgesondert und nicht umgeschrieben.
Der lokale Teststarter aktiviert die vollständige Datenbank mit 6.236 Referenzen:
3.427 Güte-Übersetzungen, 2.809 gekennzeichnete Bubenheim-Ersatzübersetzungen.
Alif-/Hamza-Schreibvarianten werden nur bei eindeutiger Wortfolge zugelassen.

Automatisierte Tests prüfen Parallelität, Reihenfolge, Wiederanlauf, Satzreste,
Transaktionsfehler, Zeitlimits, verspätete Antworten und geschützte Leser-Snapshots.
Ein beschleunigter Dauerlauf mit simulierten Modellzeiten ist kein echter
Latenz- oder Qualitätsnachweis. Zur Live-Abnahme denselben freigegebenen Ausschnitt,
danach mindestens fünf Minuten zusammenhängenden Vortrag testen. Messen: Zeit bis
Arabisch, Übersetzung, Prüfung und Veröffentlichung; offene Aufträge; gehaltene
Stellen; tatsächlich ausgelassene, hinzugefügte oder falsch übersetzte Aussagen.
