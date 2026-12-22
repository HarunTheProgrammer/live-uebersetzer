import {PilotAudio} from './pilot-audio';

const sampleRate=16000;
const targetBytes=8*sampleRate*2;

// Wrap the exact PCM samples from the live worklet; no normalization or codec.
export function probeWav(chunks:ArrayBuffer[]){
  const size=chunks.reduce((n,chunk)=>n+chunk.byteLength,0);
  if(!size||chunks.some(chunk=>chunk.byteLength%2))throw new Error('Ungültige Testaufnahme.');
  const bytes=new Uint8Array(44+size),view=new DataView(bytes.buffer);
  const text=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)bytes[offset+i]=value.charCodeAt(i);};
  text(0,'RIFF');view.setUint32(4,36+size,true);text(8,'WAVE');text(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,size,true);
  let offset=44,energy=0,peak=0,clipped=0;
  for(const chunk of chunks){bytes.set(new Uint8Array(chunk),offset);offset+=chunk.byteLength;}
  for(let i=44;i<bytes.length;i+=2){const x=Math.abs(view.getInt16(i,true))/32768;energy+=x*x;peak=Math.max(peak,x);if(x>=.999)clipped++;}
  return {blob:new Blob([bytes],{type:'audio/wav'}),seconds:size/(sampleRate*2),rms:Math.sqrt(energy/(size/2)),peak,clippedPercent:100*clipped/(size/2)};
}

export async function recordProbe(device:string,channel:number,progress:(seconds:number,level:number)=>void,signal:AbortSignal){
  const audio=new PilotAudio();const chunks:ArrayBuffer[]=[];
  let size=0,capturing=false,timer:ReturnType<typeof setTimeout>|undefined;
  let complete!:()=>void,fail!:(error:Error)=>void;
  const done=new Promise<void>((resolve,reject)=>{complete=resolve;fail=reject;});
  // A device can end while permission/setup is still pending.
  void done.catch(()=>{});
  const abort=()=>{capturing=false;audio.close();fail(new Error('Mikrofontest abgebrochen.'));};
  signal.addEventListener('abort',abort,{once:true});
  try{
    if(signal.aborted)throw new Error('Mikrofontest abgebrochen.');
    // Cancellation must also finish while the browser is awaiting permission.
    const interrupted=done.then(()=>{throw new Error('Mikrofontest wurde vorzeitig beendet.');});
    const info=await Promise.race([interrupted,audio.prepare(device,channel,level=>{if(capturing)progress(size/(sampleRate*2),level);},()=>fail(new Error('Mikrofon wurde während des Tests unterbrochen.')),chunk=>{
      if(!capturing)return;
      const part=chunk.slice(0,Math.min(chunk.byteLength,targetBytes-size));chunks.push(part);size+=part.byteLength;
      if(size>=targetBytes){capturing=false;complete();}
    })]);
    if(signal.aborted)throw new Error('Mikrofontest abgebrochen.');
    capturing=true;progress(0,0);
    // Sample count determines duration; the wall clock catches stalled capture.
    timer=setTimeout(()=>fail(new Error('Nicht genug Audiodaten empfangen. Eingang und Browser prüfen.')),12000);
    await done;
    return {...probeWav(chunks),info};
  }finally{capturing=false;clearTimeout(timer);signal.removeEventListener('abort',abort);audio.close();}
}
