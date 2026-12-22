# Arabische und deutsche Originalrede

Die parallele Pipeline erkennt beide Sprachen im selben laufenden Abschnitt.
Es gibt keine lateinische Umschrift. Für den späteren Vergleich mit einer
bereitgestellten Audiodatei bleiben arabische Schrift, deutsche Originalrede
und deutsche Ausgabe getrennt nachvollziehbar.

| Erkannter Abschnitt | Verarbeitung | Ausgabe |
| --- | --- | --- |
| Arabisch | Quellenabgleich, sonst Übersetzung und konfigurierte Kontextprüfung | Deutscher Text; Original aufbewahrt |
| Eindeutiger vollständiger Qurʾān-Vers | Bestehende Datenbank, Güte e. V. vor Bubenheim | Unverändertes Quellenzitat mit Herkunft |
| Deutsch | Mitschrift direkt übernehmen | Deutsche Originalrede; kein Übersetzungs- oder Prüfmodellaufruf |
| Fehlende, nicht unterstützte oder widersprüchliche Sprachkennung | Original speichern und zur Aufsicht zurückhalten | Leser sehen „Wird geprüft“ |

## Verarbeitung

`ContextClient` setzt für Gemini Transcribe 1 die Sprachhinweise `['ar', 'de']`,
`VERBATIM` und Wortzeitstempel. Die `languageCode`-Angabe gehört in der
generateContent-Antwort zu `part.audioTranscription`; regionale Codes wie
`de-DE` und `ar-SA` werden für das Routing auf `de` beziehungsweise `ar`
abgebildet. Der ursprüngliche Code und ein vorhandenes Sprecherlabel bleiben
an den erkannten Segmenten erhalten. Die Angaben sind Modellvorhersagen,
keine garantierte Spracherkennung.

Die Wort-Endzeit bestimmt weiterhin, welchem überlappenden Aufnahmefenster
ein Wort gehört. Nur neu zugehörige Wörter bilden die Sprachsegmente. Ein
Sprachwechsel schließt den bisherigen Textpuffer, auch ohne Satzzeichen.
Ein kurzer Rest wird beim Pausieren oder Wiederaufnehmen verarbeitet.
Keine Aussage wird beim Sprachwechsel aus dem Kontext vervollständigt.

ASR und Textaufträge bleiben parallel; die Veröffentlichung bleibt geordnet.
Ein schon fertiger deutscher Abschnitt kann daher auf eine vorherige arabische
Übersetzung warten. Deutsche Rede wird auch bei Wiederholungsversuchen aus
dem gespeicherten Original übernommen und keiner KI-Umschreibung zugeführt.
Die Übersetzung und Prüfung arabischer Passagen erhalten ausschließlich
arabischen Text als Kontext.

Lateinische Buchstaben allein gelten ausdrücklich nicht als Beweis für
Deutsch. Fehlende Sprachmetadaten und nicht unterstützte Sprachen werden als
`und` behandelt. Ein als Deutsch etikettiertes Segment mit arabischer Schrift
oder ein als Arabisch etikettierter rein lateinischer Text wird ebenfalls
zur Prüfung zurückgehalten. Ein lateinisch geschriebener Name innerhalb
eines arabischen Satzes löst keinen künstlichen Sprachwechsel aus.
Sprachwechsel, die das Modell nicht korrekt segmentiert, benötigen deshalb
weiterhin den menschlichen Abgleich.

## Speicherung und Anzeige

- Audioaufträge behalten Rohmitschrift, Wortzeitstempel und `segments` mit
  Originaltext, Sprache, ursprünglichem Sprachcode und Start-/Endzeit.
- Textaufträge und Ausgabezeilen speichern `sourceText`, `sourceLanguage`
  und `outputKind`. `sourceAr`/`ar` und das Snapshot-Feld `arabic` bleiben
  aus Kompatibilitätsgründen bestehen; sie können jetzt beide Sprachen enthalten.
- Die Aufsicht sieht die Originalmitschrift mit Richtungserkennung, Sprachlabel
  und Sekunden seit Abschnittsbeginn. Die Quellenansicht jeder Ausgabezeile
  zeigt ihren Originaltext und den Zeitbereich des Textauftrags. Dieser Bereich
  ist eine Zuordnungshilfe, keine exakte Satz- oder Untertitelzeit.
- Leser sehen nur freigegebene Ausgabe und Herkunftsart. Gesperrte Inhalte,
  interne Originaltexte und Prüfdetails werden nicht an Leser übertragen.
- Bereits gespeicherte Aufträge ohne Sprachmetadaten werden wie bisher als
  arabische Aufträge fortgesetzt. Neue mehrsprachige ASR-Antworten ohne
  Sprachkennung werden dagegen nicht stillschweigend als Arabisch ausgelegt.

## Verwenden

Den laufenden Server zuerst regulär beenden und in der eigenen PowerShell
aus dem Projektverzeichnis neu starten:

```powershell
node pilot/start-parallel.mjs
```

Der Starter nutzt den Produktionsbuild `.next-parallel` und die bestehende
Konfiguration. Nach Codeänderungen bei Bedarf vorher bauen:

```powershell
$env:PILOT_NEXT_DIST = 'parallel'
node node_modules/next/dist/bin/next build --webpack
```

Bei einem Wechsel von Arabisch zu Deutsch die Aufnahme **weiterlaufen lassen**.
Die Schaltfläche „Fragerunde ohne Aufnahme“ ist eine bewusste Aufnahmepause,
kein Sprachwahlschalter. Die ältere serielle Pipeline und der alte Live-Modus
wurden nicht auf mehrsprachige Verarbeitung umgestellt.

## Prüfung

`node --test pilot/bilingual.test.mjs` prüft mit simulierten API-Antworten
Sprachwechsel, Zeitüberlappung, fehlende Metadaten, deutsche Originaltreue,
geordnete Veröffentlichung, Wiederaufnahme und das geschützte Qurʾān-Zitat
zwischen deutschen Abschnitten. Diese Tests belegen die Verarbeitung,
nicht die Erkennungsqualität einer echten Aufnahme. Der reale gemischte
Audiotest folgt mit der vom Nutzer bereitgestellten Datei.

API-Schema: [AudioTranscriptionConfig](https://googleapis.github.io/js-genai/release_docs/interfaces/types.AudioTranscriptionConfig.html)
und [offizielle SDK-Typen: Transcription / WordInfo](https://github.com/googleapis/js-genai/blob/main/src/types.ts).
