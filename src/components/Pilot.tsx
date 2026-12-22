'use client';
/* Full document navigation is intentional: microphone Permissions-Policy differs by route. */
/* eslint-disable @next/next/no-html-link-for-pages */

import {useCallback,useEffect,useRef,useState} from 'react';
import {PilotAudio, type Binding} from '@/lib/pilot-audio';
import styles from './Pilot.module.css';
import PilotDiagnostics,{type StreamDiagnostics} from './PilotDiagnostics';
import PilotAudioProbe from './PilotAudioProbe';

type Role='reader'|'moderator'|'director';
type Line={id:string;number:number;version:number;de:string;sourceLanguage?:string|null;sourceText?:string;sourceStart?:number;sourceEnd?:number;outputKind?:string|null;chunkNumber?:number;incomplete?:boolean;quran?:{surah:number;ayah:number;edition:string;version:string;sourceVersion?:string;sourceLabel?:string;sourceNotes?:string;matchMode?:string;sourceUrl:string;sourceLocator:string;arabicSource:string}|null;review?:{verdict:string;reason:string;mode:string;model:string|null}|null;status:'live'|'held'|'corrected';correction:null|{reason:string;time:string;revision:number}};
type Snapshot={sessionId:string;sectionId:string|null;section:number;revision:number;mode:'live'|'pause'|'german'|'stopped';transport:'idle'|'connecting'|'ready'|'draining'|'error';notice:string;engine:'demo'|'gemini';lines:Line[];arabic?:{id:string;text:string;at:string;incomplete?:boolean;segments?:{text:string;language:string;start:number;end:number}[]|null}[];usage?:{totalTokenCount:number|null}|null;diagnostics?:StreamDiagnostics|null;reports?:StreamDiagnostics[]};
const languageLabel=(language?:string|null)=>language==='ar'?'Arabisch':language==='de'?'Deutsch':'Sprache unklar';
const titles={reader:'Live mitlesen',moderator:'Aufsicht',director:'Regie'};
const modes={live:'Live',pause:'Pause',german:'Übersetzung im Saal / Fragerunde',stopped:'Anzeige gestoppt'};

export default function Pilot({role}:{role:Role}) {
  const [authorized,setAuthorized]=useState(false);
  const [checked,setChecked]=useState(false);
  const [password,setPassword]=useState('');
  const [engine,setEngine]=useState<'demo'|'gemini'>('demo');
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [error,setError]=useState('');
  const [connection,setConnection]=useState('Verbindung wird aufgebaut …');
  const [busy,setBusy]=useState(false);
  const [dark,setDark]=useState(false);
  const [font,setFont]=useState(22);
  const [follow,setFollow]=useState(true);
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([]);
  const [device,setDevice]=useState('');
  const [channel,setChannel]=useState(0);
  const [audioInfo,setAudioInfo]=useState('Noch kein Eingang geöffnet.');
  const [level,setLevel]=useState(0);
  const [gainDb,setGainDb]=useState(0);
  const [draft,setDraft]=useState<{line:Line;de:string;reason:string}|null>(null);
  const audio=useRef<PilotAudio|null>(null);
  const tail=useRef<HTMLDivElement>(null);
  const newest=useRef<Snapshot|null>(null);

  const request=useCallback(async(path:string,data?:unknown)=>{
    const response=await fetch(path,{method:data===undefined?'GET':'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Pilot-Role':role},...(data===undefined?{}:{body:JSON.stringify(data)})});
    const result=await response.json();
    if(!response.ok){if(response.status===401){setAuthorized(false);setSnapshot(null);}throw new Error(result.error||'Anfrage fehlgeschlagen.');}
    return result;
  },[role]);

  useEffect(()=>{
    let active=true;
    fetch('/auth/me',{cache:'no-store',headers:{'X-Pilot-Role':role}}).then(response=>response.ok?response.json():Promise.reject()).then(data=>{if(active){setAuthorized(data.role===role);setEngine(data.engine);}}).catch(()=>{}).finally(()=>{if(active)setChecked(true);});
    return()=>{active=false;};
  },[request,role]);

  useEffect(()=>{
    if(!authorized)return;
    let source:EventSource|null=null;let last=Date.now();let generation=0;let disposed=false;let reconnect:ReturnType<typeof setTimeout>|undefined;
    const clear=(message:string)=>{setSnapshot(null);setConnection(message);};
    const close=()=>{generation++;source?.close();source=null;clearTimeout(reconnect);};
    const open=()=>{
      if(disposed)return;
      close();clear('Verbindung wird aufgebaut …');
      if(document.hidden)return;
      last=Date.now();const own=generation;source=new EventSource(`/events?role=${role}`);
      source.addEventListener('snapshot',(event)=>{
        if(own!==generation||document.hidden)return;
        try{
          const next:Snapshot=JSON.parse((event as MessageEvent).data);const previous=newest.current;
          if(previous?.sessionId===next.sessionId&&next.revision<previous.revision)return;
          newest.current=next;last=Date.now();setSnapshot(next);setConnection('Verbunden');
        }catch{clear('Anzeige kann nicht aktualisiert werden.');}
      });
      source.onerror=()=>{
        if(own!==generation)return;
        close();clear('Verbindung unterbrochen. Text ausgeblendet.');
        const closedGeneration=generation;
        request('/auth/me').then(()=>{if(!disposed&&closedGeneration===generation)reconnect=setTimeout(open,1500);}).catch(()=>{});
      };
    };
    const visibility=()=>{if(document.hidden){close();clear('Anzeige pausiert im Hintergrund.');}else open();};
    const pagehide=()=>{close();clear('Verbindung unterbrochen.');audio.current?.close();};
    const timer=setInterval(()=>{if(source&&Date.now()-last>30000){close();clear('Keine aktuellen Daten. Text ausgeblendet.');reconnect=setTimeout(open,1500);}},1000);
    document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pagehide);window.addEventListener('pageshow',open);open();
    return()=>{disposed=true;close();clearInterval(timer);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pagehide);window.removeEventListener('pageshow',open);};
  },[authorized,request,role]);

  useEffect(()=>()=>audio.current?.close(),[]);
  const lastLine=snapshot?.lines.at(-1);
  useEffect(()=>{if(follow)tail.current?.scrollIntoView({block:'end'});},[lastLine?.id,lastLine?.version,follow]);
  useEffect(()=>{
    if(snapshot&&snapshot.mode!=='live')audio.current?.pause();
    if(snapshot&&(snapshot.mode==='stopped'||snapshot.transport==='error'||snapshot.transport==='idle')){audio.current?.close();audio.current=null;}
  },[snapshot]);

  async function run(action:()=>Promise<void>){setBusy(true);setError('');try{await action();}catch(e){setError(e instanceof Error?e.message:'Aktion fehlgeschlagen.');}finally{setBusy(false);}}
  async function login(){await run(async()=>{const result=await request('/auth/login',{role,password});setPassword('');setEngine(result.engine);setAuthorized(true);});}
  async function session(type:string){
    if(!snapshot)return;
    await run(async()=>{
      const starting=['start','restart'].includes(type);
      if(starting){audio.current?.close();audio.current=null;}
      else if(type==='stop')audio.current?.pause();
      else if(audio.current&&!await audio.current.finishInput())setError('Der letzte Audioblock wurde nicht bestätigt. Bitte die Diagnose des Tonendes prüfen.');
      let prepared:PilotAudio|null=null;
      try{
        if(starting&&engine==='gemini'){
          prepared=new PilotAudio();audio.current=prepared;
          const info=await prepared.prepare(device,channel,setLevel,()=>setError('Audioeingang unterbrochen. Bitte neu starten.'),undefined,gainDb);setAudioInfo(`${info} · Verstärkung +${gainDb} dB`);
        }
        const result:Binding=await request('/session/actions',{type,actionId:crypto.randomUUID(),sessionId:snapshot.sessionId,sectionId:snapshot.sectionId});
        if(prepared)await prepared.connect(result,()=>setError('Tonverbindung beendet. Status der Regie prüfen.'));
      }catch(e){prepared?.close();throw e;}
    });
  }
  async function replay(pcm:ArrayBuffer,gain:number){
    if(!snapshot||snapshot.mode==='live'||snapshot.mode==='stopped'||snapshot.transport==='draining')return;
    await run(async()=>{
      audio.current?.close();const player=new PilotAudio();
      let binding:Binding|undefined;
      try{
        binding=await request('/session/actions',{type:'start',actionId:crypto.randomUUID(),sessionId:snapshot.sessionId,sectionId:snapshot.sectionId});
        audio.current=player;
        await player.connect(binding!,()=>setError('Übertragung der Aufnahme unterbrochen.'));
        await player.play(pcm,seconds=>setAudioInfo(`Gespeicherte Aufnahme · +${gain} dB · ${seconds.toFixed(1)} / ${(pcm.byteLength/32000).toFixed(1)} Sekunden gesendet`));
        if(!await player.finishInput())throw new Error('Letzter Audioblock der Aufnahme wurde nicht bestätigt.');
        await request('/session/actions',{type:'pause',actionId:crypto.randomUUID(),sessionId:binding!.sessionId,sectionId:binding!.sectionId});
      }catch(error){player.close();throw error;}
    });
  }
  async function lineAction(line:Line,type:string,de?:string,reason?:string){
    if(!snapshot)return;
    await run(async()=>{
      await request(`/lines/${line.id}/actions`,{type,actionId:crypto.randomUUID(),sessionId:snapshot.sessionId,sectionId:snapshot.sectionId,expectedVersion:line.version,...(de===undefined?{}:{de,reason})});
      if(type==='correct')setDraft(null);
    });
  }
  async function listDevices(){await run(async()=>{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});stream.getTracks().forEach(t=>t.stop());
    setDevices((await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'));
  });}
  const showText=snapshot&&snapshot.mode!=='stopped'&&(role!=='reader'||!['error','connecting'].includes(snapshot.transport));
  const correction=showText?[...snapshot.lines].filter(l=>l.correction&&l.status!=='held').sort((a,b)=>b.correction!.revision-a.correction!.revision)[0]:undefined;
  const jump=(id:string)=>{setFollow(false);document.getElementById(`line-${id}`)?.scrollIntoView({block:'center',behavior:'smooth'});};

  return <main className={`${styles.shell} ${dark?styles.dark:''}`}>
    <header className={styles.header}><a className={styles.brand} href="/">HEIDELBERG <span>Live Übersetzer</span></a><span className={styles.role}>{titles[role]}</span></header>
    <div className={styles.content}>
      <div className={styles.intro}><span className={styles.eyebrow}>Arabisch und Deutsch · Text-Pilot</span><h1>{role==='reader'?'Dem Vortrag folgen.':titles[role]==='Regie'?'Die Übertragung steuern.':'Gemeinsam auf Bedeutung achten.'}</h1><p>{role==='reader'?'Arabische Rede wird übersetzt, deutsche Rede mitgeschrieben. Die Aufsicht kann einzelne Aussagen sperren und berichtigen.':role==='moderator'?'Vergleiche die Originalmitschrift mit der deutschen Ausgabe und dem Ton. Die Zeitbereiche helfen bei der Zuordnung.':'Ein gemeinsamer Textstrom für alle Zuhörer. Arabisch und Deutsch werden im laufenden Abschnitt erkannt.'}</p></div>
      {!checked?<div className={styles.panel}>Zugang wird geprüft …</div>:!authorized?<form className={styles.login} onSubmit={e=>{e.preventDefault();void login();}}>
        <h2>{role==='reader'?'Mit Zugangscode teilnehmen':`${titles[role]} anmelden`}</h2><label htmlFor="password">{role==='reader'?'Lesecode':'Rollencode'}</label><input id="password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={12}/><button disabled={busy}>{busy?'Anmelden …':'Zugang öffnen'}</button><p>Den passenden Code erhältst du vom Veranstalter.</p>
      </form>:<>
        {engine==='demo'&&<div className={styles.demo}>DEMO · Beispielsätze zum Testen der Bedienung. Keine Live-Übersetzung.</div>}
        <section className={styles.status} aria-live="polite"><span className={`${styles.dot} ${snapshot?.mode==='live'&&snapshot.transport==='ready'?styles.live:''}`}/><div><strong>{snapshot?modes[snapshot.mode]:connection}</strong><p>{snapshot?`${snapshot.notice}${snapshot.transport==='draining'?' · Letzte Antworten werden abgeschlossen.':''}`:'Der Text erscheint erst nach einem aktuellen Serverstand.'}</p></div><span className={styles.section}>Abschnitt {snapshot?.section||'–'}</span></section>
        {role==='director'&&<section className={styles.panel}>
          {engine==='gemini'&&<><h2>Audioeingang</h2><div className={styles.controls}><button className={styles.secondary} disabled={busy||snapshot?.mode==='live'} onClick={()=>void listDevices()}>Eingänge anzeigen</button><label>Gerät<select value={device} disabled={busy||snapshot?.mode==='live'} onChange={e=>setDevice(e.target.value)}><option value="">Systemstandard (bewusst verwenden)</option>{devices.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></label><label>Kanal<select value={channel} disabled={busy||snapshot?.mode==='live'} onChange={e=>setChannel(Number(e.target.value))}><option value={0}>1 / Links</option><option value={1}>2 / Rechts</option></select></label></div><p>{audioInfo}</p><label>Pegel <meter min={0} max={1} value={level}/></label></>}
          <div className={styles.controls}><button disabled={busy||!snapshot||snapshot.mode==='live'||snapshot.transport==='draining'} onClick={()=>void session(snapshot?.mode==='stopped'?'restart':'start')}>{snapshot?.mode==='stopped'?'Ausdrücklich neu starten':'Neuen Abschnitt starten'}</button><button className={styles.secondary} disabled={busy||!snapshot||snapshot.mode==='stopped'} onClick={()=>void session('pause')}>Pause</button><button className={styles.secondary} disabled={busy||!snapshot||snapshot.mode==='stopped'} onClick={()=>void session('german')}>Fragerunde ohne Aufnahme</button>{engine==='demo'&&<button className={styles.secondary} disabled={busy||snapshot?.mode!=='live'} onClick={()=>void run(async()=>{await request('/demo/next',{});})}>Demo-Satz senden</button>}</div>
          {['transcribe','parallel'].includes(snapshot?.diagnostics?.pipeline||'')&&snapshot?.transport==='error'&&<button disabled={busy} onClick={()=>void session('retry')}>Ausstehende Aufträge erneut verarbeiten</button>}
          <p>Bei einem Sprachwechsel weiterlaufen lassen: Die parallele Pipeline erkennt Arabisch und Deutsch automatisch. „Fragerunde ohne Aufnahme“ hält die Aufnahme an. Neuer Abschnitt leert die Leseransicht. Pause verarbeitet den letzten Aufnahmeblock. Bei Fehlern zuerst ausstehende Aufträge erneut verarbeiten.</p>
          {engine==='gemini'&&<PilotAudioProbe device={device} channel={channel} disabled={busy||!snapshot||snapshot.mode==='live'||snapshot.mode==='stopped'||snapshot.transport==='draining'} onBusy={setBusy} gainDb={gainDb} onGain={setGainDb} onReplay={replay}/>}
        </section>}
        {role!=='reader'&&<button className={styles.stop} disabled={!snapshot||snapshot.mode==='stopped'} onClick={()=>void session('stop')}>Anzeige sofort stoppen</button>}
        {role!=='reader'&&snapshot&&<PilotDiagnostics report={snapshot.diagnostics||null} reports={snapshot.reports||[]} transport={snapshot.transport}/>}
        {role==='reader'&&<div className={styles.toolbar}><div className={styles.controls}><button className={styles.secondary} aria-label="Schrift verkleinern" onClick={()=>setFont(x=>Math.max(18,x-2))}>A−</button><button className={styles.secondary} aria-label="Schrift vergrößern" onClick={()=>setFont(x=>Math.min(36,x+2))}>A+</button><button className={styles.secondary} onClick={()=>setDark(x=>!x)}>{dark?'Helle Ansicht':'Dunkle Ansicht'}</button><label><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/> Automatisch folgen</label></div>{correction&&<button className={styles.correctionLink} onClick={()=>jump(correction.id)}>Berichtigung in Zeile {correction.number} ansehen ↗</button>}</div>}
        <div className={role==='moderator'?styles.columns:undefined}>
          <section aria-label="Deutscher Lesetext" className={styles.transcript} style={{fontSize:role==='reader'?font:20}} onWheel={()=>setFollow(false)} onTouchMove={()=>setFollow(false)}>
            {showText&&snapshot.lines.length?snapshot.lines.map(line=><article id={`line-${line.id}`} key={line.id} className={`${styles.line} ${line.status==='held'?styles.held:''} ${line.status==='corrected'?styles.corrected:''}`}>
              <div className={styles.lineMeta}><span>ZEILE {line.number}</span><span>{line.status==='held'?'Wird geprüft':line.status==='corrected'?'Berichtigt':'Vorläufig'}</span></div>
              {role!=='reader'&&line.chunkNumber&&<small>Audioauftrag {line.chunkNumber}</small>}
              {role!=='reader'&&line.incomplete&&<small>Aussage unvollständig oder Prüfung unsicher. Vor Freigabe mit dem Originalton abgleichen.</small>}
              {line.outputKind&&<small>{line.outputKind==='original'?'Deutsche Originalrede':line.outputKind==='quotation'?'Quellenzitat aus dem Qurʾān':line.outputKind==='unresolved'?'Sprache unklar · Original zur Prüfung':'Übersetzung aus dem Arabischen'}</small>}
              {role!=='reader'&&line.review&&<small>{line.review.model?`KI-Prüfung (${line.review.model})`:'Sprachverarbeitung'}: {line.review.reason||line.review.verdict}</small>}
              {role!=='reader'&&line.sourceText&&<details><summary>Original · {languageLabel(line.sourceLanguage)}{line.sourceStart!==undefined&&line.sourceEnd!==undefined?` · Textbereich ${line.sourceStart.toFixed(1)}–${line.sourceEnd.toFixed(1)} s`:''}</summary><p dir="auto" lang={line.sourceLanguage==='ar'?'ar':line.sourceLanguage==='de'?'de':undefined}>{line.sourceText}</p></details>}
              <p>{line.de}</p>{line.quran&&<><small>Qurʾān {line.quran.surah}:{line.quran.ayah} · <a href={line.quran.sourceUrl} target="_blank" rel="noreferrer">{line.quran.sourceLabel||(line.quran.edition==='bubenheim'?'Bubenheim / Elias · QuranEnc':'Güte e. V.')}</a> · Stand {line.quran.sourceVersion||line.quran.version}{role!=='reader'&&<> · {line.quran.sourceLocator} · Abgleich: {line.quran.matchMode==='alif-variant'?'Alif-/Hamza-Schreibvariante':'exakt'} · Arabische Quelle: <a href={line.quran.arabicSource} target="_blank" rel="noreferrer">Tanzil</a></>}</small>{line.quran.sourceNotes&&<details><summary>Hinweise aus der Quelle</summary><p>{line.quran.sourceNotes}</p></details>}</>}{line.correction&&line.status!=='held'&&<small>Berichtigung · {new Date(line.correction.time).toLocaleTimeString('de-DE',{timeZone:'Europe/Berlin'})} · {line.correction.reason}</small>}
              {role==='moderator'&&<div className={styles.controls}><button className={styles.secondary} disabled={busy} onClick={()=>void lineAction(line,line.status==='held'?'release':'hold')}>{line.status==='held'?'Freigeben':'Sperren'}</button><button className={styles.secondary} disabled={busy} onClick={()=>{setDraft({line,de:line.de,reason:''});setFollow(false);}}>Berichtigen</button><small>Version {line.version}</small></div>}
              {draft?.line.id===line.id&&role==='moderator'&&<form className={styles.edit} onSubmit={e=>{e.preventDefault();void lineAction(draft.line,'correct',draft.de,draft.reason);}}><label>Berichtigter deutscher Text<textarea value={draft.de} maxLength={700} required onChange={e=>setDraft({...draft,de:e.target.value})}/></label><label>Kurzer Grund (auch für Leser sichtbar)<input value={draft.reason} maxLength={140} required onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>{draft.line.version!==line.version&&<p>Zeile inzwischen geändert. Dein Entwurf bleibt erhalten. <button type="button" className={styles.secondary} onClick={()=>setDraft({...draft,line})}>Aktuelle Version übernehmen</button></p>}<div className={styles.controls}><button disabled={busy||draft.line.version!==line.version}>Berichtigung veröffentlichen</button><button type="button" className={styles.secondary} onClick={()=>setDraft(null)}>Abbrechen</button></div></form>}
            </article>):<div className={styles.empty}><span>↳</span><h2>{!snapshot?'Warte auf Verbindung':snapshot.mode==='stopped'?'Die Anzeige wurde gestoppt':snapshot.transport==='error'?'Übertragung unterbrochen':'Bereit zum Mitlesen'}</h2><p>{snapshot?.mode==='stopped'?'Nur die Regie kann einen neuen Abschnitt freigeben.':!showText?'Die Anzeige bleibt bis zur sicheren Fortsetzung leer.':'Sobald der erste Satz vorliegt, erscheint er hier.'}</p></div>}
            <div ref={tail}/>
          </section>
          {role==='moderator'&&<aside className={styles.arabic}><h2>Originalmitschrift · Arabisch / Deutsch</h2><p>Arabisch in arabischer Schrift, Deutsch im Original. Sekunden beziehen sich auf den Abschnittsbeginn; keine lateinische Umschrift.</p>{showText&&snapshot.arabic?.map(a=><div key={a.id}>{a.incomplete&&<small>Unabgeschlossener Resttext</small>}<small>{new Date(a.at).toLocaleTimeString('de-DE',{timeZone:'Europe/Berlin'})}</small>{a.segments?.length?a.segments.map((segment,index)=><div key={index}><small>{languageLabel(segment.language)} · {segment.start.toFixed(1)}–{segment.end.toFixed(1)} s</small><p dir="auto" lang={segment.language==='und'?undefined:segment.language}>{segment.text}</p></div>):<p dir="auto">{a.text}</p>}</div>)}</aside>}
        </div>
        {!follow&&role==='reader'&&<button className={styles.toLive} onClick={()=>setFollow(true)}>Zum Live-Text ↓</button>}
        <footer className={styles.footer}><span>Vorläufige Übersetzung · Kein geprüftes Wortprotokoll</span><button className={styles.secondary} onClick={()=>void run(async()=>{await request('/auth/logout',{});audio.current?.close();setAuthorized(false);setSnapshot(null);})}>Abmelden</button></footer>
      </>}
      {error&&<div role="alert" className={styles.error}>{error}<button aria-label="Meldung schließen" onClick={()=>setError('')}>×</button></div>}
      <nav className={styles.nav}><a href="/">Mitlesen</a><a href="/mod">Aufsicht</a><a href="/admin">Regie</a></nav>
    </div>
  </main>;
}
