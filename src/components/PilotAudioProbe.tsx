import {useEffect,useRef,useState} from 'react';
import {recordProbe} from '@/lib/pilot-probe';
import styles from './Pilot.module.css';

type Result=Awaited<ReturnType<typeof recordProbe>>&{url:string};
const db=(value:number)=>value>0?`${(20*Math.log10(value)).toFixed(1)} dBFS`:'Stille';

export default function PilotAudioProbe({device,channel,disabled,onBusy}:{device:string;channel:number;disabled:boolean;onBusy:(busy:boolean)=>void}){
  const [recording,setRecording]=useState(false),[seconds,setSeconds]=useState<number|null>(null),[level,setLevel]=useState(0);
  const [result,setResult]=useState<Result|null>(null),[error,setError]=useState('');
  const active=useRef<AbortController|null>(null),url=useRef<string|null>(null);
  useEffect(()=>()=>{active.current?.abort();if(url.current)URL.revokeObjectURL(url.current);},[]);
  async function record(){
    if(active.current)return;
    const controller=new AbortController();active.current=controller;
    if(url.current){URL.revokeObjectURL(url.current);url.current=null;}
    setResult(null);setError('');setSeconds(null);setRecording(true);onBusy(true);
    try{
      const data=await recordProbe(device,channel,(elapsed,value)=>{setSeconds(elapsed);setLevel(value);},controller.signal);
      if(controller.signal.aborted)return;
      url.current=URL.createObjectURL(data.blob);setResult({...data,url:url.current});
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Mikrofontest fehlgeschlagen.');}
    finally{active.current=null;setRecording(false);setLevel(0);onBusy(false);}
  }
  return <section aria-label="Lokaler Mikrofontest" className={styles.pending}>
    <h3>Mikrofon vorab anhören</h3>
    <p>Acht Sekunden mit dem oben gewählten Gerät und Kanal. Gleiche Audioverarbeitung wie live; die Aufnahme bleibt in diesem Tab und wird nicht an Gemini oder den Server gesendet.</p>
    <div className={styles.controls}><button className={styles.secondary} disabled={disabled||recording} onClick={()=>void record()}>Mikrofon testen (8 s)</button>{recording&&<button className={styles.secondary} onClick={()=>active.current?.abort()}>Test abbrechen</button>}</div>
    {recording&&<p role="status">{seconds===null?'Mikrofon wird geöffnet …':`Jetzt sprechen · noch ${Math.max(0,Math.ceil(8-seconds))} Sekunden`} <meter aria-label="Testpegel" min={0} max={1} value={level}/></p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<div><p>{result.info}</p><audio controls src={result.url} aria-label="Mikrofontest anhören" style={{maxWidth:'100%'}}/><p>{result.seconds.toFixed(1)} Sekunden · mittlerer Pegel {db(result.rms)} · Spitze {db(result.peak)} · {result.clippedPercent.toFixed(2)} % der Samples nahe Vollaussteuerung</p><p>{result.peak===0?'Die Aufnahme enthält nur Stille. Gerät, Kanal und Stummschaltung prüfen.':result.rms<.01?'Der mittlere Pegel ist niedrig; auch Sprechpausen senken diesen Wert. Bitte auf Verständlichkeit hören.':result.clippedPercent>1?'Viele Samples liegen nahe Vollaussteuerung. Bitte auf Verzerrungen hören und den Eingangspegel prüfen.':'Bitte anhören: Sind alle gesprochenen Wörter vollständig und klar? Pegelwerte allein belegen keine gute Sprachqualität.'}</p><small>Die angezeigten Browserfilter erfassen keine zusätzlichen Filter im Razer-/Windows-Treiber. Die Aufnahme verschwindet beim Neuladen oder beim nächsten Test.</small></div>}
  </section>;
}
