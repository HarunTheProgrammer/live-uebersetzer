import styles from './Pilot.module.css';

export type StreamDiagnostics={
  section?:number;audioFrames?:number;audioSeconds?:number;inputCharacters?:number;outputCharacters?:number;
  lastAudioAt?:string|null;lastSignalAt?:string|null;lastInputAt?:string|null;lastOutputAt?:string|null;
  inputFlushAt?:string|null;drainStartedAt?:string|null;drainDeadlineAt?:string|null;closedAt?:string|null;
  pendingInput?:string;pendingOutput?:string;reason?:string|null;remainderLineIds?:string[];
};
const time=(value?:string|null)=>value?new Date(value).toLocaleTimeString('de-DE',{timeZone:'Europe/Berlin'}):'Noch nichts';
const reasons:Record<string,string>={quiet:'Nachlauf nach Ruhephase beendet',timeout:'Nachlaufgrenze erreicht',error:'Verbindung unterbrochen',stopped:'Sofort gestoppt',restart:'Server neu gestartet'};

function Remainders({report}:{report:StreamDiagnostics}){
  return <>
    {report.pendingOutput?.trim()&&<div className={styles.pending}><strong>Deutscher Resttext · intern</strong><p>{report.pendingOutput}</p><small>{report.remainderLineIds?.length?'Als gesperrte Zeile(n) gespeichert. Die Aufsicht kann nach Abgleich mit dem Ton freigeben oder berichtigen.':'Wartet noch auf ein erkanntes Satzende. Noch nicht für Leser veröffentlicht.'}</small></div>}
    {report.pendingInput?.trim()&&<div className={styles.pending}><strong>Arabischer Resttext · intern</strong><p lang="ar" dir="rtl">{report.pendingInput}</p></div>}
  </>;
}

export default function PilotDiagnostics({report,reports,transport}:{report:StreamDiagnostics|null;reports:StreamDiagnostics[];transport:string}){
  return <section className={styles.panel} aria-label="Übertragungsdiagnose">
    <h2>Übertragungsdiagnose</h2>
    {!report?<p>Messwerte erscheinen, sobald Ton an Gemini gesendet wird. Für frühere Tests gibt es keine nachträglichen Messwerte.</p>:<>
      <div className={styles.diagnosticGrid}>
        <div><strong>1 · Audio im Backend</strong><p>{(report.audioSeconds||0).toFixed(1)} Sekunden · {report.audioFrames||0} Blöcke</p><small>Zuletzt weitergereicht: {time(report.lastAudioAt)}<br/>Pegel über 1 %: {time(report.lastSignalAt)}</small></div>
        <div><strong>2 · Arabisches Transkript</strong><p>{report.inputCharacters||0} Zeichen von Gemini</p><small>Zuletzt: {time(report.lastInputAt)}</small></div>
        <div><strong>3 · Deutsche Ausgabe</strong><p>{report.outputCharacters||0} Zeichen von Gemini</p><small>Zuletzt: {time(report.lastOutputAt)}</small></div>
      </div>
      <p>Audio-Blöcke können Stille enthalten. Der Pegel ist kein Nachweis verständlicher Sprache. Die Transkriptzeiten zeigen den Empfang bei uns, nicht den Sprechzeitpunkt.</p>
      {transport==='draining'?<p role="status"><strong>Nachlauf läuft.</strong> Audio-Ende gesendet um {time(report.drainStartedAt)}. Wir warten mindestens 15 Sekunden und danach auf fünf Sekunden ohne weitere Ausgabe, höchstens bis {time(report.drainDeadlineAt)}. Bitte noch keinen neuen Abschnitt starten.</p>:report.reason&&<p><strong>{reasons[report.reason]||'Verbindung beendet'}</strong> · {time(report.closedAt)}. Eine Ruhephase garantiert keine vollständige Übersetzung.</p>}
      {report.drainStartedAt&&<p>Letzter Audioblock vom Backend bestätigt: {report.inputFlushAt?time(report.inputFlushAt):'Keine Bestätigung – Tonende prüfen.'}</p>}
      <Remainders report={report}/>
    </>}
    {!!reports.length&&<details><summary>Gespeicherte Abschlussberichte früherer Abschnitte</summary>{reports.map((old,index)=><div className={styles.pending} key={`${old.section}-${index}`}><strong>Abschnitt {old.section} · {reasons[old.reason||'']||'Beendet'}</strong><p>Audio {time(old.lastAudioAt)} · Arabisch {time(old.lastInputAt)} · Deutsch {time(old.lastOutputAt)}</p><Remainders report={old}/></div>)}</details>}
  </section>;
}
