# Architektur des Text-Piloten

**Aktueller Standard:** unabhängige ASR- und Textarbeiter mit optionaler Helium-Prüfung.
Der vollständige neue Ablauf und das UML stehen in
[PARALLEL-KONTEXTPRUEFUNG.md](PARALLEL-KONTEXTPRUEFUNG.md).
Dieses Dokument beschreibt die gemeinsamen Rollen und die weiterhin verfügbare
serielle Referenz (`GEMINI_PIPELINE=transcribe`). Deren Zeitlimits und
Abhängigkeiten gelten nicht für die neue parallele Variante.

Die Vorgaben aus dem Drei-Agenten-Konzept, der Gemini-Übergabe und dem Website-UML
sind hier auf den bestehenden Fork übertragen. Die getrennte Anwendung aus der
Übergabe wurde nicht zusätzlich eingebunden. Der Pilot enthält Agent 1 und eine
menschliche Aufsicht. Alle verbindlichen Zustandsänderungen liegen im Backend.

## Komponenten

```mermaid
flowchart TD
  subgraph Browser
    R["Regie /admin"]
    M["Aufsicht /mod"]
    L["Leser /"]
  end
  subgraph Server["Ein Node.js-Prozess"]
    A["Rollenprüfung und Befehle"]
    S["Store und Snapshot-Filter"]
    G["Audiofenster und Auftragswarteschlange"]
  end
  D[("SQLite auf dauerhaftem Volume")]
  API["Gemini Transcribe 1"]
  TEXT["Gemini 3.8 Flash"]
  R -->|"HTTPS-Befehle"| A
  M -->|"Sperren, Berichtigen, Stopp"| A
  R -->|"PCM16 über WSS"| G
  G <-->|"Audio → Arabisch"| API
  G <-->|"Arabisch → Deutsch"| TEXT
  G -->|"Getrennte Transkripte"| S
  A --> S
  S <--> D
  S -->|"SSE · nur deutsche Lesefassung"| L
  S -->|"SSE · interner Stand"| M
  S -->|"SSE · Status"| R
```

Leser abonnieren ausschließlich den Zustand. Ein Aufruf der Leseransicht erzeugt
keine Gemini-Verbindung. Nach Anmeldung gelten kurze, undurchsichtige HTTP-only
Cookies je Rolle. Der API-Schlüssel bleibt im Serverprozess. Schreibbefehle und
Audio-WebSocket prüfen außerdem den exakten Origin.

## Zeilen und Eingriffe

```mermaid
classDiagram
  class Session {
    UUID sessionId
    UUID sectionId
    UUID streamId
    int revision
    mode
    transport
  }
  class Line {
    UUID id
    UUID sectionId
    int number
    int version
    string de
    status
    correction
    privateHistory
  }
  class Action {
    string actionId
    UUID sessionId
    UUID sectionId
    int expectedVersion
    type
    actor
  }
  Session "1" --> "*" Line
  Action --> Session : steuert
  Action --> Line : bearbeitet
```

Die SQLite-Tabelle `state` speichert den Zustand als JSON, `actions` speichert
Befehle und deren Ergebnis. Das ist eine bewusste Vereinfachung für einen kleinen,
betreuten Pilot. Es ist kein normalisiertes Mehrbenutzersystem. Jede Moderation
schreibt den neuen Zustand und die Befehlsquittung in einer Transaktion. Erst nach
dem Commit wird ein Snapshot verteilt. `audio_jobs` hält Reihenfolge, Zeitbereiche,
Bearbeitungsstatus, arabische und deutsche Ergebnisse sowie vorübergehend PCM.
Die erfolgreiche Veröffentlichung und das Entfernen des Audio-BLOBs erfolgen
gemeinsam in einer Transaktion. Auftragskennungen verhindern doppelte Veröffentlichungen.

## Arabische Transkription und separate Übersetzung

```mermaid
sequenceDiagram
  participant B as Regie
  participant S as Server und SQLite
  participant A as Transcribe 1
  participant T as Textübersetzung
  participant L as Leser
  B->>S: PCM-Blöcke fortlaufend
  S->>S: Audiofenster mit Kennung speichern
  S->>A: WAV und arabische Wortzeitstempel anfordern
  A-->>S: Arabisch und Wortzeiten
  S->>S: Wörter zuordnen und Arabisch speichern
  S->>T: Neuer Text, Satzrest und Kontext
  T-->>S: Deutsche Aussagen und offener arabischer Rest
  S->>S: Quelltext prüfen und Ergebnis speichern
  S-->>L: Freigegebene deutsche Lesefassung
  B->>S: Letzten Audioblock bestätigen lassen, dann Pause
  S->>S: Restfenster und alle offenen Aufträge abschließen
  alt Verarbeitungsfehler
    S-->>B: Fehlerstufe und Wiederholen anbieten
  else Aufträge abgeschlossen
    S-->>B: Pause und leere Warteschlange
  end
```

Audiofenster sind etwa sechs bis zehn Sekunden lang und überlappen zwei Sekunden.
Die Übernahmegrenze liegt eine Sekunde vor dem Ende eines nichtfinalen Fensters;
das nächste Fenster übernimmt die folgenden Wörter anhand ihrer Endzeitstempel.
Gleiche Wörter werden nicht anhand ihrer Schreibweise entfernt, damit echte
Wiederholungen erhalten bleiben. Die Genauigkeit dieser Zuordnung hängt von den
Wortzeitstempeln des Modells ab. Beim Abschluss wird bis zum tatsächlichen Ende übernommen.

Die Aufträge laufen seriell. Ein unvollständiger arabischer Satzrest wird mit dem
nächsten Text übersetzt; die letzten drei Übersetzungseinträge liefern Kontext.
Die strukturierte Antwort muss den gesamten neuen arabischen Quelltext in der
richtigen Reihenfolge auf Übersetzungen und Rest verteilen. Das prüft Abdeckung,
keine semantische Richtigkeit. Unvollständige Schlussaussagen werden gesperrt.

Fehler lassen gespeicherte Aufträge erhalten. Ein Wiederholungsversuch verwendet
vorhandenes Arabisch und veröffentlicht erfolgreiche Aufträge nicht erneut.
Unverarbeitetes Audio wird nach 24 Stunden beim nächsten Start oder Prüftakt aus
dem Auftrag entfernt; erfolgreiche Aufträge geben es sofort frei. Das noch offene
RAM-Fenster kann bei einem harten Prozessabsturz verloren gehen. Bei erkanntem
Verbindungsabbruch wird es zuvor gespeichert. Texte und Moderationen bleiben erhalten.

## Veröffentlichung und Moderation

```mermaid
sequenceDiagram
  participant M as Aufsicht
  participant S as Server
  participant D as SQLite
  participant L as Leser
  M->>S: correct mit actionId und expectedVersion
  S->>D: BEGIN und Version prüfen
  alt Version aktuell
    S->>D: Fassung, Historie, Quittung speichern und COMMIT
    S-->>M: Bestätigung
    S-->>L: Gefilterter Gesamtstand mit neuer Revision
  else Version veraltet
    S->>D: ROLLBACK
    S-->>M: 409, Entwurf im Browser behalten
  end
```

Identische Wiederholungen eines Befehls wirken nur einmal. Dieselbe Kennung mit
anderem Inhalt wird abgewiesen. Eine Sperre entfernt Originaltext, frühere
Berichtigungsgründe und interne Historie aus dem Leser-Snapshot. Die Freigabe stellt
die zuletzt gültige Fassung wieder her. Modellnachrichten erzeugen neue Zeilen und
überschreiben keine bearbeitete Zeile. Arabische Einträge bleiben ein unabhängiger
interner Zeitverlauf, keine angeblich wortgetreue Paarung.

## Abschnitt und Stopp

```mermaid
stateDiagram-v2
  [*] --> Pause
  Pause --> Verbindungsaufbau: Start der Regie
  Verbindungsaufbau --> Live: Pipeline bereit und erster Audioblock
  Live --> Nachlauf: Pause oder Deutsch / Fragerunde
  Nachlauf --> Pause: Alle Aufträge abgeschlossen
  Nachlauf --> Unterbrochen: Verarbeitungsfehler
  Live --> Unterbrochen: Ausfall oder Zeitlimit
  Verbindungsaufbau --> Unterbrochen: Setupfehler
  Unterbrochen --> Verbindungsaufbau: Neuer Abschnitt
  Unterbrochen --> Nachlauf: Gespeicherte Aufträge erneut verarbeiten
  Live --> Gestoppt: Stopp
  Nachlauf --> Gestoppt: Stopp
  Pause --> Gestoppt: Stopp
  Gestoppt --> Verbindungsaufbau: Ausdrücklicher Neustart der Regie
```

Fachmodus (`live`, `pause`, `german`, `stopped`) und Transportzustand sind getrennt.
Der Stopp ist dauerhaft gespeichert, entzieht den Sender und verwirft dessen
späte Ausgaben. Pause und Fragerunde schließen nach Verarbeitung der Aufträge. Eine
weitere Regie kann keine zweite Sendeberechtigung erhalten. Beim Prozessneustart
werden alte Sender ungültig; Moderationen und Stopps bleiben gespeichert.

Beim Pausieren leert das AudioWorklet auch seinen letzten Teilblock. Ein
WebSocket-Bestätigungspaket bestätigt dessen Verarbeitung im Backend, bevor der
Browser Pause anfordert. Danach werden das finale Fenster und etwaiger arabischer
Satzrest verarbeitet. Jeder API-Schritt hat 30 Sekunden Zeitlimit und höchstens
zwei Versuche. Mehr als sechs offene Audioaufträge unterbrechen die Aufnahme mit
sichtbarem Rückstau. Die Regie kann gespeicherte Aufträge erneut verarbeiten.
Der optionale Adapter `GEMINI_PIPELINE=legacy-live` verwendet weiterhin
`audioStreamEnd` mit heuristischem Nachlauf von 15 bis 45 Sekunden.
Nur die Aufsicht kann gesperrte deutsche Schlussfragmente prüfen und freigeben.
Diagnosewerte und Abschlussberichte sind ausschließlich für Regie und Aufsicht
sichtbar. Bereits empfangene Reste bleiben auch nach Abbruch oder Neustart erhalten.

SSE liefert vollständige, rollenabhängige Snapshots. Ein neuer Abonnent wird vor
dem Lesen registriert. Browser leeren die Lesefläche bei Verbindungsfehlern,
Hintergrundwechsel und Wiederkehr aus dem Seiten-Cache. Erst ein neuer vollständiger
Stand zeigt Text. Ältere Revisionen derselben Sitzung werden abgelehnt. Texte
werden nicht in Local Storage gehalten.

## Weiterführende Ideen

| Idee | Möglicher Ausbau | Grenze zum Pilot |
|---|---|---|
| Zusätzlicher unabhängiger Gegencheck | Den bereits vorhandenen Helium-Prüfschritt fachlich evaluieren oder um einen unabhängigen Prüfer ergänzen | Keine nachträglichen automatischen Änderungen an veröffentlichten Zeilen |
| Agent 3 | Passagen in einem lokalen, rechtmäßig nutzbaren Shamela-Bestand suchen | Fundstellen als Kandidaten kennzeichnen; keine ungesprochenen Zitate ergänzen |
| Audioausgabe | Opt-in-Ton auf Zuhörergeräten mit eigenem Übertragungsweg | Erst nach Textabnahme; Umgang mit bereits gesprochenen Fehlern definieren |

Shamela-Recherche und Audioausgabe sind nur in `pilot/future-agents.mjs`
beschrieben. Agent 2 ist inzwischen optional vor der ersten Veröffentlichung
implementiert; es werden keine Quellenrechercheprozesse gestartet.
