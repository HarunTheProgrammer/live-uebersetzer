import styles from './Pilot.module.css';

export type StreamDiagnostics={
  pipeline?:string;bufferedSeconds?:number;queued?:number;
  reviewMode?:string;reviewModel?:string;translateModel?:string;asrActive?:number;textActive?:number;asrConcurrency?:number;textConcurrency?:number;asrQueued?:number;textQueued?:number;oldestPendingMs?:number;targetMs?:number;error?:string;
  jobs?:{id:string;kind?:string;sequence:number;textSequence?:number;start:number;duration:number;status:string;stage?:string;attempts?:number;ar?:string;de?:string;sourceLanguage?:string;outputKind?:string;error?:string;asrMs?:number;translateMs?:number;reviewMs?:number;latencyMs?:number;review?:{verdict:string;reason:string;mode:string;model:string|null}}[];
  section?:number;audioFrames?:number;audioSeconds?:number;inputCharacters?:number;outputCharacters?:number;
  lastAudioAt?:string|null;lastSignalAt?:string|null;lastInputAt?:string|null;lastOutputAt?:string|null;
  inputFlushAt?:string|null;drainStartedAt?:string|null;drainDeadlineAt?:string|null;closedAt?:string|null;
  pendingInput?:string;pendingOutput?:string;reason?:string|null;remainderLineIds?:string[];
};
const time=(value?:string|null)=>value?new Date(value).toLocaleTimeString('de-DE',{timeZone:'Europe/Berlin'}):'Noch nichts';
const reasons:Record<string,string>={completed:'Alle Audioaufträge abgeschlossen',quiet:'Nachlauf nach Ruhephase beendet',timeout:'Nachlaufgrenze erreicht',error:'Verarbeitung unterbrochen',stopped:'Sofort gestoppt',restart:'Server neu gestartet'};
const stages:Record<string,string>={queued:'Wartet',transcribing:'Sprache und Originaltext werden erkannt',transcribed:'Originaltext gespeichert',translating:'Deutsch wird übersetzt',translated:'Übersetzung gespeichert',reviewing:'Kontext wird geprüft',ready:'Wartet auf vorherigen Text',done:'Verarbeitet',failed:'Fehler – erneut verarbeiten'};
const verdicts:Record<string,string>={original:'Deutsche Originalrede',pass:'Plausibilitätsprüfung ohne Befund',rewrite:'Formulierung überarbeitet',uncertain:'Unsicher – Aufsicht erforderlich',unavailable:'Prüfung nicht abgeschlossen – Aufsicht erforderlich'};

function Remainders({report}:{report:StreamDiagnostics}){
  return <>
    {report.pendingOutput?.trim()&&<div className={styles.pending}><strong>Deutscher Resttext · intern</strong><p>{report.pendingOutput}</p><small>{report.remainderLineIds?.length?'Als gesperrte Zeile(n) gespeichert. Die Aufsicht kann nach Abgleich mit dem Ton freigeben oder berichtigen.':'Wartet noch auf ein erkanntes Satzende. Noch nicht für Leser veröffentlicht.'}</small></div>}
    {report.pendingInput?.trim()&&<div className={styles.pending}><strong>Rest der Originalmitschrift · intern</strong><p dir="auto">{report.pendingInput}</p></div>}
  </>;
}

export default function PilotDiagnostics({report,reports,transport}:{report:StreamDiagnostics|null;reports:StreamDiagnostics[];transport:string}){
  return <section className={styles.panel} aria-label="Übertragungsdiagnose">
    <h2>Übertragungsdiagnose</h2>
    {!report?<p>Messwerte erscheinen, sobald Ton an Gemini gesendet wird. Für frühere Tests gibt es keine nachträglichen Messwerte.</p>:<>
      <div className={styles.diagnosticGrid}>
        <div><strong>1 · Audio im Backend</strong><p>{(report.audioSeconds||0).toFixed(1)} Sekunden · {report.audioFrames||0} Blöcke</p><small>Zuletzt empfangen: {time(report.lastAudioAt)}<br/>Pegel über 1 %: {time(report.lastSignalAt)}</small></div>
        <div><strong>2 · Originalmitschrift AR / DE</strong><p>{report.inputCharacters||0} Zeichen von Gemini</p><small>Zuletzt: {time(report.lastInputAt)}</small></div>
        <div><strong>3 · Deutsche Ausgabe</strong><p>{report.outputCharacters||0} Zeichen im Lesetext</p><small>Zuletzt: {time(report.lastOutputAt)}</small></div>
      </div>
      <p>Audio-Blöcke können Stille enthalten. Der Pegel ist kein Nachweis verständlicher Sprache. Die Transkriptzeiten zeigen den Empfang bei uns, nicht den Sprechzeitpunkt.</p>
      {['transcribe','parallel'].includes(report.pipeline||'')?<>
        <p><strong>Gemini Transcribe 1 → Originalmitschrift und deutsche Ausgabe</strong><br/>{(report.bufferedSeconds||0).toFixed(1)} Sekunden im Aufnahmefenster · {report.queued||0} offene Audioaufträge.</p>
        {report.pipeline==='parallel'&&<div className={styles.pending}>
          <strong>Parallele Verarbeitung · Prüfung vor Veröffentlichung</strong>
          <p>Erkennung: {report.asrActive||0}/{report.asrConcurrency} aktiv · Textverarbeitung: {report.textActive||0}/{report.textConcurrency} aktiv.<br/>Offen: {report.asrQueued||0} Audioaufträge und {report.textQueued||0} Textaufträge.</p>
          <p>Übersetzung: {report.translateModel} · Prüfung: {report.reviewModel}.<br/>{report.reviewMode==='auto'?'Arabische Übersetzungen werden vor der Anzeige geprüft. Deutsche Originalrede bleibt unverändert.':report.reviewMode==='suggest'?'Nur Hinweise: Überarbeitungen bleiben Vorschläge für die Aufsicht.':'KI-Prüfung ist ausgeschaltet.'}</p>
          <p>Ältester offener Auftrag: {((report.oldestPendingMs||0)/1000).toFixed(1)} s seit Aufnahmebeginn des Fensters. Ziel: {((report.targetMs||20000)/1000).toFixed(0)} s, keine garantierte Frist.</p>
          {(report.oldestPendingMs||0)>(report.targetMs||20000)&&<p role="status">Latenzziel überschritten. Aufnahme und Warteschlangen beobachten.</p>}
          <small>Eine KI-Prüfung garantiert keine korrekte Mitschrift oder Übersetzung. Unsichere Übersetzungen und unklare Sprachzuordnungen bleiben gesperrt.</small>
        </div>}
        {transport==='draining'&&<p role="status">Der letzte Aufnahmeblock und alle offenen Aufträge werden verarbeitet. Neue Aufnahme erst nach Abschluss starten.</p>}
        {report.reason&&<p>{reasons[report.reason]||report.reason} · {time(report.closedAt)}</p>}
        {report.error&&<p role="alert">{report.error}</p>}
        {!!report.jobs?.length&&<details open><summary>Letzte Verarbeitungsaufträge</summary>{report.jobs.map(job=><div className={styles.pending} key={job.id}><strong>{job.kind==='text'?`Text ${job.textSequence}`:`Audio ${job.sequence}`} · {stages[job.status]||job.status}</strong><p>{job.start.toFixed(1)}–{(job.start+job.duration).toFixed(1)} s{job.asrMs!==undefined?` · Erkennung ${(job.asrMs/1000).toFixed(1)} s`:''}{job.translateMs!==undefined?` · Übersetzung ${(job.translateMs/1000).toFixed(1)} s`:''}{job.reviewMs!==undefined?` · Prüfung ${(job.reviewMs/1000).toFixed(1)} s`:''}{job.latencyMs!==undefined?` · Bis Anzeige ${(job.latencyMs/1000).toFixed(1)} s`:''}{(job.attempts||0)>1?' · Wiederholungsversuch':''}</p>{job.sourceLanguage&&<small>{job.sourceLanguage==='ar'?'Arabisch':job.sourceLanguage==='de'?'Deutsch · Originalrede':'Sprache unklar'}</small>}{job.ar&&<p dir="auto">{job.ar}</p>}{job.de&&<p>{job.de}</p>}{job.review&&<p><strong>{verdicts[job.review.verdict]||job.review.verdict}</strong><br/>{job.review.reason}</p>}{job.error&&<p role="alert">{job.error}</p>}</div>)}</details>}
      </>:transport==='draining'?<p role="status"><strong>Nachlauf läuft.</strong> Audio-Ende gesendet um {time(report.drainStartedAt)}. Wir warten mindestens 15 Sekunden und danach auf fünf Sekunden ohne weitere Ausgabe, höchstens bis {time(report.drainDeadlineAt)}. Bitte noch keinen neuen Abschnitt starten.</p>:report.reason&&<p><strong>{reasons[report.reason]||'Verbindung beendet'}</strong> · {time(report.closedAt)}. Eine Ruhephase garantiert keine vollständige Übersetzung.</p>}
      {report.drainStartedAt&&<p>Letzter Audioblock vom Backend bestätigt: {report.inputFlushAt?time(report.inputFlushAt):'Keine Bestätigung – Tonende prüfen.'}</p>}
      <Remainders report={report}/>
    </>}
    {!!reports.length&&<details><summary>Gespeicherte Abschlussberichte früherer Abschnitte</summary>{reports.map((old,index)=><div className={styles.pending} key={`${old.section}-${index}`}><strong>Abschnitt {old.section} · {reasons[old.reason||'']||'Beendet'}</strong><p>Audio {time(old.lastAudioAt)} · Original {time(old.lastInputAt)} · Deutsch {time(old.lastOutputAt)}</p><Remainders report={old}/></div>)}</details>}
  </section>;
}
