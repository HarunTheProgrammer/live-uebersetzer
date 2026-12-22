# Live Übersetzer · Heidelberg Text-Pilot

Arabische Vorträge gemeinsam auf Deutsch mitlesen. Eine Regie sendet den Ton,
eine zweisprachige Aufsicht kann Text sperren oder berichtigen. Leser benötigen
nur einen Browser und einen Zugangscode.

**Aktueller Stand:** Text-Pilot mit dauerhaft gespeicherter Moderation.
Der neue Gemini-Weg transkribiert mit Gemini Transcribe 1 und verarbeitet mehrere
Textaufträge unabhängig davon. Gemini Helium übersetzt und kann vor der ersten
Anzeige eine zusätzliche Kontextprüfung durchführen. Die neue Parallelität ist
automatisiert geprüft; echte Helium-Latenz und fachliche Qualität sind noch nicht
abgenommen. Ohne Aktivierung bleibt die Demo lokal.

## Start

Node.js 24 LTS verwenden.

```sh
npm ci
npm run pilot:setup
npm run dev
```

Die lokal erzeugte, von Git ignorierte `.env.pilot.local` enthält drei verschiedene
Zugangscodes. Öffne `http://localhost:3000` zum Lesen, `/mod` für die Aufsicht und
`/admin` für die Regie. `npm run build` und `npm start` starten den Produktionsbuild.
Immer diese Skripte verwenden, da der Pilot einen eigenen HTTP-/SSE-/WS-Server hat.

- [Start, Bedienung und Gemini-Probe](docs/START-DE.md)
- [Parallele Verarbeitung, Helium-Prüfung und eigener Teststart](docs/PARALLEL-KONTEXTPRUEFUNG.md)
- [Architektur und UML](docs/ARCHITEKTUR-PILOT.md)
- [Tests und offene Abnahme](docs/ABNAHME-PILOT.md)
- [Spätere Agenten und Audioausgabe als Code-Kommentar](pilot/future-agents.mjs)

```sh
npm test
npm run typecheck
npm run build
npm run test:integration
```

Agent 1 übersetzt. Agent 2 prüft optional vor der Veröffentlichung; bei unsicheren
Stellen entscheidet die Aufsicht. Agent 3 (lokale Shamela-Recherche) und
gesprochene Ausgabe bleiben weiterführende Ideen.

Dieser Fork basiert auf
[google-gemini/gemini-live-translate-livekit](https://github.com/google-gemini/gemini-live-translate-livekit).
Apache-2.0-Lizenz und bestehende Copyright-Hinweise bleiben erhalten. Die früheren
LiveKit-Dateien bleiben als Entwicklungsreferenz im Repository, sind im neuen
Server jedoch gesperrt. Ältere Anleitungen zu LiveKit und Cloud Run beziehen sich
auf diesen Vorgänger, nicht auf den SQLite-Pilot.

Originalmaterial: Copyright 2026 Google LLC. Software unter Apache 2.0,
sonstige ursprüngliche Materialien unter CC-BY 4.0. Bereitstellung ohne Gewähr.
Dieser Fork ist kein offizielles Google-Produkt.
