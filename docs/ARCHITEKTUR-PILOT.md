# Architektur des Text-Piloten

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
    G["Gemini-Adapter · Agent 1"]
  end
  D[("SQLite auf dauerhaftem Volume")]
  API["Gemini Live Translate"]
  R -->|"HTTPS-Befehle"| A
  M -->|"Sperren, Berichtigen, Stopp"| A
  R -->|"PCM16 über WSS"| G
  G <--> API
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
dem Commit wird ein Snapshot verteilt.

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
  Verbindungsaufbau --> Live: Gemini bestätigt und erster Audioblock
  Live --> Nachlauf: Pause oder Deutsch / Fragerunde
  Nachlauf --> Pause: Verbindung geschlossen
  Live --> Unterbrochen: Ausfall oder Zeitlimit
  Verbindungsaufbau --> Unterbrochen: Setupfehler
  Unterbrochen --> Verbindungsaufbau: Neuer Abschnitt
  Live --> Gestoppt: Stopp
  Nachlauf --> Gestoppt: Stopp
  Pause --> Gestoppt: Stopp
  Gestoppt --> Verbindungsaufbau: Ausdrücklicher Neustart der Regie
```

Fachmodus (`live`, `pause`, `german`, `stopped`) und Transportzustand sind getrennt.
Der Stopp ist dauerhaft gespeichert, entzieht den Sender und verwirft dessen
späte Ausgaben. Pause und Fragerunde schließen nach begrenztem Nachlauf. Eine
weitere Regie kann keine zweite Sendeberechtigung erhalten. Beim Prozessneustart
werden alte Sender ungültig; Moderationen und Stopps bleiben gespeichert.

Beim Pausieren leert das AudioWorklet auch seinen letzten Teilblock. Ein
WebSocket-Bestätigungspaket bestätigt dessen Verarbeitung im Backend, bevor der
Browser Pause anfordert. `audioStreamEnd` startet mindestens 15 Sekunden Nachlauf;
fünf Sekunden ohne weitere Modell-Ausgabe beenden ihn, spätestens endet er nach
45 Sekunden. Dies ist eine lokale Heuristik und keine Vollständigkeitsbestätigung.
Empfangene deutsche Resttexte werden als gesperrte Zeilen gespeichert, arabische
Reste intern. Nur die Aufsicht kann deutsche Reste prüfen und freigeben.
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
| Agent 2 | Bedeutung gegen arabischen Kontext prüfen; Verneinungen, Bedingungen, Zahlen und Zuschreibungen markieren | Nur Vorschläge an die Aufsicht, keine eigenen Veröffentlichungen |
| Agent 3 | Passagen in einem lokalen, rechtmäßig nutzbaren Shamela-Bestand suchen | Fundstellen als Kandidaten kennzeichnen; keine ungesprochenen Zitate ergänzen |
| Audioausgabe | Opt-in-Ton auf Zuhörergeräten mit eigenem Übertragungsweg | Erst nach Textabnahme; Umgang mit bereits gesprochenen Fehlern definieren |

Diese Ideen sind nur in `pilot/future-agents.mjs` beschrieben. Es werden keine
zusätzlichen Modelle, Tools oder Rechercheprozesse gestartet.
