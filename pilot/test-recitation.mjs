import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadEnvFile} from 'node:process';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {wav,AudioWindows} from './transcribe.mjs';
import {Store} from './store.mjs';
import {ContextClient} from './context-client.mjs';
import {QuranStore,normalizeArabic,normalizeArabicForMatch} from './quran-store.mjs';
import {QuranClient} from './quran-client.mjs';
import {ParallelPipeline,parallelConfig} from './parallel-pipeline.mjs';

const version='2026-12-22-full-1';

export function inspectPcm(pcm){
  if(!pcm.length||pcm.length%2||pcm.length>30*32000)throw new Error('Testaufnahme muss PCM16 Mono 16 kHz und maximal 30 Sekunden lang sein.');
  let peak=0,sum=0,clipped=0;
  for(let i=0;i<pcm.length;i+=2){const n=pcm.readInt16LE(i)/32768;peak=Math.max(peak,Math.abs(n));sum+=n*n;if(Math.abs(n)>=32767/32768)clipped++;}
  if(!peak)throw new Error('Testaufnahme enthält nur digitale Stille.');
  const windows=[],builder=new AudioWindows(w=>windows.push({start:w.start,duration:w.duration,commitFrom:w.commitFrom,commitUntil:w.commitUntil}),{minSeconds:4,maxSeconds:6,overlapSeconds:2});
  for(let i=0;i<pcm.length;i+=3200)builder.push(pcm.subarray(i,i+3200));builder.cut(true);
  return {seconds:pcm.length/32000,peak,rms:Math.sqrt(sum/(pcm.length/2)),clippedSamples:clipped,windows};
}

export async function prepareRecitation(folder='data/recitation-tests',{surah=112,ayah=4}={}){
  if(!Number.isInteger(surah)||surah<1||surah>114||!Number.isInteger(ayah)||ayah<1||ayah>286)throw new Error('Ungültige Testreferenz.');
  const id=`${String(surah).padStart(3,'0')}${String(ayah).padStart(3,'0')}`;
  const source={url:`https://everyayah.com/data/Alafasy_128kbps/${id}.mp3`,reciter:'Mishary Rashid Alafasy',reference:`${surah}:${ayah}`};
  mkdirSync(folder,{recursive:true});const mp3=join(folder,`alafasy-${id}.mp3`),wave=join(folder,`alafasy-${id}.wav`);
  if(!existsSync(mp3)){
    const response=await fetch(source.url,{signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error(`Rezitationsdownload: HTTP ${response.status}`);
    const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length<1000||bytes.length>3000000)throw new Error('Unerwartete Größe der Aufnahme.');
    writeFileSync(mp3,bytes,{flag:'wx'});
    writeFileSync(join(folder,`alafasy-${id}.source.json`),JSON.stringify({...source,downloadedAt:new Date().toISOString(),bytes:bytes.length},null,2));
  }
  const converted=spawnSync(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-i',mp3,'-map','0:a:0','-ac','1','-ar','16000','-f','s16le','pipe:1'],{windowsHide:true,timeout:20000,maxBuffer:2_000_000});
  if(converted.error||converted.status!==0)throw new Error('MP3 konnte nicht dekodiert werden. FFmpeg im PATH prüfen (oder FFMPEG_PATH setzen).');
  const pcm=Buffer.from(converted.stdout),audio=inspectPcm(pcm);writeFileSync(wave,wav(pcm));
  const report={mode:'prepare-only',geminiCalled:false,source,audio,wav:wave};
  writeFileSync(join(folder,`prepared-${id}.json`),JSON.stringify(report,null,2));
  return {pcm,report};
}

export function assessRecitation(state,expected,error){
  const transcript=state.arabic.map(x=>x.text).join(' '),variants=[expected.ar,...(expected.withBasmala?[expected.withBasmala]:[])];
  const strictSourceMatches=variants.some(ar=>normalizeArabic(transcript)===normalizeArabic(ar));
  const sourceMatches=variants.some(ar=>normalizeArabicForMatch(transcript)===normalizeArabicForMatch(ar));
  const includesBasmala=expected.withBasmala&&normalizeArabicForMatch(transcript)===normalizeArabicForMatch(expected.withBasmala);
  const lines=state.lines,quotes=lines.filter(l=>l.quran),quote=quotes.length===1&&(lines.length===1||includesBasmala)&&lines.every(l=>l.status==='live')&&quotes[0].quran.surah===(expected.surah||112)&&quotes[0].quran.ayah===(expected.ayah||4)&&quotes[0].de===expected.de;
  return {passed:!error&&sourceMatches&&!!quote,sourceMatches,strictSourceMatches,exactQuotePublished:!!quote,transcript,lines:lines.map(({de,status,quran})=>({de,status,quran})),error:error||null};
}

// Uses the production PCM windowing, ASR pool, text pool, durable journal API,
// quote lookup and ordered publication. No port or active lecture DB is touched.
export async function runRecitation(pcm,{client,expected,config=parallelConfig({...process.env,PILOT_REVIEW:'auto'}),pace=true,signal,onProgress=()=>{},timeoutMs=pcm.length/32+65000}={}){
  inspectPcm(pcm);
  const store=new Store(':memory:'),initial=store.get();
  const binding=store.action('director','recitation-test',{actionId:randomUUID(),type:'start',sessionId:initial.sessionId,sectionId:initial.sectionId});
  store.updateStream(binding.streamId,s=>{s.transport='ready';});
  const began=performance.now(),events=[];let pipeline,finished=false,error=null,lastState='',timer;
  let resolveDone;const done=new Promise(r=>{resolveDone=r;});
  const finish=message=>{if(finished)return;error=message||null;finished=true;resolveDone();};
  const stop=()=>{pipeline?.close();finish('Test abgebrochen.');};
  try{
    pipeline=new ParallelPipeline({journal:store.pipelineJournal(binding.streamId,store.get().sectionId),client,config,onReady:()=>{},onError:finish,onDrain:()=>finish(),onDiagnostics:report=>{
      const state=JSON.stringify(report.jobs.map(j=>[j.id,j.stage,j.status]));
      if(state!==lastState){lastState=state;const event={elapsedMs:Math.round(performance.now()-began),asrActive:report.asrActive,textActive:report.textActive,jobs:report.jobs.map(({kind,sequence,stage,status})=>({kind,sequence,stage,status}))};events.push(event);onProgress(event);}
    }});
    timer=setTimeout(()=>{pipeline.close();finish('Gesamtzeitlimit des Tests überschritten.');},timeoutMs);
    signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
    for(let i=0;i<pcm.length&&!finished;i+=3200){
      const frame=pcm.subarray(i,i+3200);pipeline.send(frame);
      if(pace)await delay(frame.length/32);else await Promise.resolve();
    }
    if(!finished){pipeline.confirmInputFlush();pipeline.drain();}
    await done;
    return {...assessRecitation(store.get(),expected,error),elapsedMs:Math.round(performance.now()-began),events,diagnostics:pipeline.diagnostics()};
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);pipeline?.close();store.close();}
}

async function main(){
  const args=process.argv.slice(2);
  if(args.some(a=>!['--prepare','--live'].includes(a))||args.length>1)throw new Error('Aufruf: node pilot/test-recitation.mjs --prepare oder --live');
  const {pcm,report}=await prepareRecitation();
  console.log(`Aufnahme vorbereitet: ${report.source.reciter}, ${report.source.reference}, ${report.audio.seconds.toFixed(2)} Sekunden; ${report.audio.windows.length} Audiofenster.`);
  if(!args.includes('--live')){console.log('Nur Dateiprüfung, kein Gemini-Aufruf. Echtlauf: node pilot/test-recitation.mjs --live');return;}
  try{loadEnvFile('.env.pilot.local');}catch{}
  const db=new QuranStore(process.env.PILOT_QURAN_DB||'data/quran.sqlite',{readOnly:true});let catalog,expected;
  try{
    catalog=db.catalog(version);const entry=catalog.entries.find(e=>e.surah===112&&e.ayah===4&&e.de);
    if(!entry)throw new Error('Geprüfter Testvers 112:4 fehlt. Zuerst pilot/quran-guete-pilot.json importieren.');
    expected={ar:db.db.prepare('SELECT ar FROM quran_arabic WHERE surah=112 AND ayah=4').get().ar,de:entry.de};
  }finally{db.close();}
  const base=new ContextClient({transcribeModel:'gemini-transcribe-1',translateModel:'gemini-helium',reviewModel:'gemini-helium'});
  const calls={transcribe:0,translate:0,review:0},instrumented={translateModel:base.translateModel,reviewModel:base.reviewModel};
  for(const name of Object.keys(calls))instrumented[name]=(...values)=>{calls[name]++;return base[name](...values);};
  const controller=new AbortController(),interrupt=()=>controller.abort();process.once('SIGINT',interrupt);
  console.log('Echter Gemini-Test startet in Echtzeit. API-Key bleibt lokal; kein Mikrofon erforderlich.');
  let result;
  try{result=await runRecitation(pcm,{client:new QuranClient(instrumented,catalog),expected,signal:controller.signal,onProgress:e=>console.log(`${(e.elapsedMs/1000).toFixed(1)} s · ASR aktiv: ${e.asrActive} · Text aktiv: ${e.textActive} · ${e.jobs.at(-1)?.status||'bereit'}`)});}
  finally{process.removeListener('SIGINT',interrupt);}
  const file=join('data/recitation-tests',`result-${Date.now()}.json`);
  writeFileSync(file,JSON.stringify({...report,mode:'live',geminiCalled:calls.transcribe>0,version,models:{asr:base.transcribeModel,translate:base.translateModel,review:base.reviewModel},calls,...result},null,2));
  console.log(JSON.stringify({passed:result.passed,sourceMatches:result.sourceMatches,exactQuotePublished:result.exactQuotePublished,error:result.error,calls,report:file},null,2));
  if(!result.passed)process.exitCode=1;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
