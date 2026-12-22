// Explicit local test profile. Secrets remain in .env.pilot.local.
import {loadEnvFile} from 'node:process';
import {existsSync} from 'node:fs';
try{loadEnvFile('.env.pilot.local');}catch{}
if(!existsSync('.next-parallel/BUILD_ID'))throw new Error('Zuerst den Parallel-Build erzeugen: $env:PILOT_NEXT_DIST="parallel"; node node_modules/next/dist/bin/next build --webpack');
Object.assign(process.env,{
  PORT:'3014',HOSTNAME:'127.0.0.1',PUBLIC_ORIGIN:'http://localhost:3014',PILOT_DB:'data/transcribe-test.sqlite',
  PILOT_ENGINE:'gemini',GEMINI_PIPELINE:'parallel',PILOT_NEXT_DIST:'parallel',
  PILOT_QURAN:'on',PILOT_QURAN_DB:'data/quran.sqlite',PILOT_QURAN_VERSION:'2026-12-22-full-1',
  GEMINI_TRANSCRIBE_MODEL:'gemini-transcribe-1',GEMINI_TRANSLATE_MODEL:'gemini-helium',GEMINI_REVIEW_MODEL:'gemini-helium',
  PILOT_REVIEW:'auto',PILOT_ASR_CONCURRENCY:'2',PILOT_TEXT_CONCURRENCY:'3',PILOT_REQUEST_TIMEOUT_MS:'15000',PILOT_REVIEW_TIMEOUT_MS:'6000'
});
console.log('Parallel-Probe: Transcribe 1 erkennt Arabisch und Deutsch. Arabisch wird mit Helium übersetzt und geprüft; deutsche Originalrede bleibt unverändert.');
console.log('Aufsicht entscheidet über unsichere Stellen. Ziel 20 Sekunden; tatsächliche Laufzeit in der Regie prüfen.');
console.log('Qurʾān-Datenbank aktiv: Güte bevorzugt, Bubenheim als gekennzeichnete Ersatzquelle.');
process.argv.push('--production');
await import('./server.mjs');
