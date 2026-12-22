import {useEffect,useRef,useState} from 'react';
import {recordProbe,probeWav} from '@/lib/pilot-probe';
import {amplifyPcm,readPcmWav} from '@/lib/pilot-pcm';
import styles from './Pilot.module.css';

type Result=ReturnType<typeof probeWav>&{url:string;info:string;original:ArrayBuffer;pcm:ArrayBuffer;clipped:number};
const db=(value:number)=>value>0?`${(20*Math.log10(value)).toFixed(1)} dBFS`:'Stille';

export default function PilotAudioProbe({device,channel,disabled,onBusy,gainDb,onGain,onReplay}:{device:string;channel:number;disabled:boolean;onBusy:(busy:boolean)=>void;gainDb:number;onGain:(value:number)=>void;onReplay:(pcm:ArrayBuffer,gainDb:number)=>Promise<void>}){
  const [recording,setRecording]=useState(false),[seconds,setSeconds]=useState<number|null>(null),[level,setLevel]=useState(0);
  const [result,setResult]=useState<Result|null>(null),[error,setError]=useState('');
  const active=useRef<AbortController|null>(null),url=useRef<string|null>(null);
  useEffect(()=>()=>{active.current?.abort();if(url.current)URL.revokeObjectURL(url.current);},[]);
  function preview(original:ArrayBuffer,info:string,gain:number){
    const amplified=amplifyPcm(original,gain),data=probeWav([amplified.bytes]);
    if(url.current)URL.revokeObjectURL(url.current);
    url.current=URL.createObjectURL(data.blob);setResult({...data,url:url.current,info,original,pcm:amplified.bytes,clipped:amplified.clipped});
  }
  async function load(file:File){
    setError('');onBusy(true);
    try{if(file.size>2_000_000)throw new Error('Die Testaufnahme ist zu groß.');preview(readPcmWav(await file.arrayBuffer()),`Geladene Aufnahme: ${file.name}`,gainDb);}
    catch(e){setError(e instanceof Error?e.message:'Aufnahme konnte nicht geladen werden.');}
    finally{onBusy(false);}
  }
  async function record(){
    if(active.current)return;
    const controller=new AbortController();active.current=controller;
    if(url.current){URL.revokeObjectURL(url.current);url.current=null;}
    setResult(null);setError('');setSeconds(null);setRecording(true);onBusy(true);
    try{
      const data=await recordProbe(device,channel,(elapsed,value)=>{setSeconds(elapsed);setLevel(value);},controller.signal);
      if(controller.signal.aborted)return;
      preview(readPcmWav(await data.blob.arrayBuffer()),data.info,gainDb);
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Mikrofontest fehlgeschlagen.');}
    finally{active.current=null;setRecording(false);setLevel(0);onBusy(false);}
  }
  return <section aria-label="Lokaler Mikrofontest" className={styles.pending}>
    <h3>Mikrofon vorab anhören</h3>
    <p>Acht Sekunden mit dem oben gewählten Gerät und Kanal. Die Originalaufnahme bleibt unverändert im Tab. Erst „An Gemini senden“ überträgt die gewählte Fassung.</p>
    <label>Verstärkung für Live-Ton und Testaufnahme<select value={gainDb} disabled={disabled||recording} onChange={event=>{const gain=Number(event.target.value);onGain(gain);if(result)preview(result.original,result.info,gain);}}>{[0,6,12,18].map(gain=><option key={gain} value={gain}>{gain===0?'Original (0 dB)':`+${gain} dB`}</option>)}</select></label>
    <p>Die Vorschau und die Übertragung verwenden denselben verstärkten Ton. Verstärkung hebt auch Hintergrundgeräusche an.</p>
    <label>Gespeicherte Testaufnahme laden (WAV, 16 kHz, Mono)<input type="file" accept="audio/wav,.wav" disabled={disabled||recording} onChange={event=>{const file=event.target.files?.[0];if(file)void load(file);event.target.value='';}}/></label>
    <div className={styles.controls}><button className={styles.secondary} disabled={disabled||recording} onClick={()=>void record()}>Mikrofon testen (8 s)</button>{recording&&<button className={styles.secondary} onClick={()=>active.current?.abort()}>Test abbrechen</button>}</div>
    {recording&&<p role="status">{seconds===null?'Mikrofon wird geöffnet …':`Jetzt sprechen · noch ${Math.max(0,Math.ceil(8-seconds))} Sekunden`} <meter aria-label="Testpegel" min={0} max={1} value={level}/></p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<div><p>{result.info} · Verstärkung +{gainDb} dB</p><audio controls src={result.url} aria-label="Mikrofontest anhören" style={{maxWidth:'100%'}}/><p>{result.seconds.toFixed(1)} Sekunden · mittlerer Pegel {db(result.rms)} · Spitze {db(result.peak)} · {result.clippedPercent.toFixed(2)} % der Samples nahe Vollaussteuerung</p><p>{result.clipped?'Die Verstärkung übersteuert diese Aufnahme. Bitte einen kleineren Wert wählen.':result.peak===0?'Die Aufnahme enthält nur Stille. Gerät, Kanal und Stummschaltung prüfen.':result.rms<.01?'Der mittlere Pegel ist niedrig; auch Sprechpausen senken diesen Wert. Bitte auf Verständlichkeit hören.':'Bitte anhören: Sind alle gesprochenen Wörter vollständig und klar? Pegelwerte allein belegen keine gute Sprachqualität.'}</p><button disabled={disabled||recording||result.clipped>0||result.peak===0} onClick={()=>void onReplay(result.pcm,gainDb)}>An Gemini senden (+{gainDb} dB, neuer Abschnitt)</button><p>Beginnt einen neuen Abschnitt und ersetzt die aktuelle Leseranzeige. Nach der Aufnahme startet automatisch der Nachlauf. Zum Vergleich anschließend dieselbe Originalaufnahme mit einer anderen Verstärkung senden.</p><small>Die angezeigten Browserfilter erfassen keine zusätzlichen Filter im Razer-/Windows-Treiber. Die Aufnahme verschwindet beim Neuladen oder beim nächsten Test.</small></div>}
  </section>;
}
