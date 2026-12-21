# Live Übersetzer

Eigene Weiterentwicklung von google-gemini/gemini-live-translate-livekit.
Die Apache-2.0-Lizenz und die Copyright-Hinweise bleiben erhalten.

## Lokal starten

Node.js 22 oder neuer und Docker Desktop mit Linux-Containern verwenden.

```powershell
Copy-Item .env.example .env.local
npm ci
docker compose up -d livekit
npm run dev -- --hostname 127.0.0.1
```

Falls Turbopack auf Windows keine Verzeichnisverknüpfungen erstellen darf,
`npm run dev:windows` und `npm run build:windows` verwenden. Diese Befehle nutzen Webpack.

In `.env.local` den eigenen Gemini API-Key und ein Veranstalterpasswort eintragen.
Die Datei wird von Git ignoriert. Das Modell muss für das Google-Konto verfügbar
sein. Der vorhandene API-Handshake stammt aus dem Upstream-Projekt und muss mit
dem tatsächlich verfügbaren Modell getestet werden.

Die Oberfläche läuft unter http://localhost:3000. Deutsch ist vorausgewählt.
Den arabischen Vortrag über die Mikrofonquelle des Veranstalter-Browsers zuführen.
Eine zweite Browserseite öffnet den Zuhörerlink. Erst bei einer angeforderten
Übersetzung beginnt die kostenpflichtige Gemini-Verbindung.

Alternativ die gesamte Anwendung mit `docker compose up --build` starten.
Die Compose-Konfiguration ist für Tests auf diesem Rechner ausgelegt. Für Handys
benötigen wir eine erreichbare HTTPS-Webadresse, eine öffentliche WSS-Adresse für
LiveKit und erreichbare WebRTC-Ports beziehungsweise TURN. Ein localhost-QR-Code
funktioniert auf einem anderen Gerät nicht.

## Architektur

```mermaid
sequenceDiagram
    participant V as Veranstalter
    participant A as Next.js
    participant L as LiveKit
    participant G as Gemini
    participant Z as Zuhörer
    V->>A: Veranstaltung anlegen
    A-->>V: Veranstalterlink und QR-Code
    V->>L: Arabisches Mikrofon-Audio
    Z->>A: Deutsch anfordern
    A->>L: Übersetzungsbot verbinden
    loop Vortrag
        L->>A: Original-Audio
        A->>G: Audio übersetzen
        G-->>A: Deutsche Sprache und Text
        A->>L: Audio und Transkript veröffentlichen
        L-->>Z: Übersetzung abspielen
    end
```

## Grenzen des aktuellen Prototyps

- Veranstaltungen liegen im Arbeitsspeicher und gehen beim Neustart verloren.
- Eine Backend-Instanz verwenden. Mehrere Instanzen benötigen gemeinsame Koordination.
- Die Oberfläche außerhalb der Startseite ist überwiegend Englisch.
- Kostenkontrolle, achtstündiger Betrieb, Sessionwechsel, Mobilgeräte und Last müssen getestet werden.
- Ein Glossar kann als Übersetzungsanweisung vorgegeben werden. Seine Einhaltung ist nicht garantiert.
- Vor öffentlichem Betrieb müssen die übernommenen API-Zugriffsrechte und Eingabeprüfungen geprüft werden.

## Prüfungen

```powershell
npm run typecheck
npm run lint
npm run build
```

Für einen echten End-to-End-Test sind ein gültiger Gemini-Zugang, ein laufender
LiveKit-Server und ein Audioeingang erforderlich.

## Stand der ersten Einrichtung

- TypeScript-Prüfung bestanden.
- Produktionsbuild mit Webpack bestanden.
- Startseite im Browser geöffnet und Deutsch als Voreinstellung geprüft.
- Fehlende Zugangsdaten ergeben HTTP 503 mit verständlichem Einrichtungshinweis.
- Docker-Compose-Konfiguration erfolgreich validiert. Der Docker-Dienst war bei der Einrichtung nicht erreichbar.
- ESLint meldet 16 Fehler und 4 Warnungen. Derselbe Befund wurde für den unveränderten Upstream-Code nachgewiesen.
- Der native Turbopack-Build scheitert in dieser Windows-Umgebung an fehlenden Rechten für Verzeichnisverknüpfungen.
- Noch kein Live-Audiotest und kein Lasttest durchgeführt.
- Der öffentliche Fork liegt unter https://github.com/HarunTheProgrammer/live-uebersetzer.
- Die ersten Anpassungen liegen im Branch `feature/arabic-german-bootstrap`.
- Die Dateien wurden über die GitHub-Oberfläche übertragen, da der lokale Git-Anmeldungshelfer keinen Zugriff auf den Windows-Anmeldespeicher erhielt.
