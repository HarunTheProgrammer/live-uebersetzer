import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync,unlinkSync,statSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {loadEnvFile} from 'node:process';
import {resolve,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {AudioWindows} from './transcribe.mjs';
import {Store} from './store.mjs';
import {ParallelPipeline,parallelConfig} from './parallel-pipeline.mjs';
import {ContextClient} from './context-client.mjs';
import {QuranStore} from './quran-store.mjs';
import {QuranClient} from './quran-client.mjs';

const version='2026-12-22-full-1';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const action=(store,type)=>{const s=store.get();return store.action('director','recorded-file-test',{type,actionId:randomUUID(),sessionId:s.sessionId,sectionId:s.sectionId});};
const json=(path,value)=>{const temp=path+'.tmp';writeFileSync(temp,JSON.stringify(value,null,2));renameSync(temp,path);};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const language=code=>code==='ar'?'Arabisch':code==='de'?'Deutsch':'Sprache unklar';
const time=seconds=>`${Math.floor(seconds/60)}:${(seconds%60).toFixed(1).padStart(4,'0')}`;

export function pcmStatistics(pcm){
  if(!pcm.length||pcm.length%2||pcm.length>2*60*60*32000)throw new Error('Aufnahme muss zwischen 1 Sample und zwei Stunden PCM16 Mono 16 kHz enthalten.');
  let peak=0,sum=0,clipped=0;
  for(let i=0;i<pcm.length;i+=2){const n=pcm.readInt16LE(i)/32768;peak=Math.max(peak,Math.abs(n));sum+=n*n;if(Math.abs(n)>=32767/32768)clipped++;}
  if(!peak)throw new Error('Aufnahme enthält nur digitale Stille.');
  return {seconds:pcm.length/32000,sampleRate:16000,channels:1,peak,rms:Math.sqrt(sum/(pcm.length/2)),clippedPercent:clipped/(pcm.length/2)*100};
}

// Every window is staged before the first API call. Independent file-test DB;
// a failed attempt can resume without replaying successful model calls.
export function stageRecording(pcm,folder,{name='Aufnahme',sha256=digest(pcm)}={}){
  const audio=pcmStatistics(pcm);mkdirSync(folder,{recursive:true});
  const database=join(folder,'pipeline.sqlite');
  if(existsSync(database)||existsSync(join(folder,'manifest.json')))throw new Error('Testordner enthält bereits eine Aufnahme. Neuen Ordner verwenden.');
  const store=new Store(database);let windows=0;
  try{
    const binding=action(store,'start'),journal=store.pipelineJournal(binding.streamId,store.get().sectionId);
    const builder=new AudioWindows(window=>journal.create({...window,kind:'audio',sequence:++windows,status:'queued',capturedAt:Date.now(),createdAt:Date.now()}),{minSeconds:4,maxSeconds:6,overlapSeconds:2});
    for(let i=0;i<pcm.length;i+=3200)builder.push(pcm.subarray(i,i+3200));builder.cut(true);
    action(store,'pause');store.finishStream(binding.streamId,{pipeline:'parallel',reason:'prepared'});
    const manifest={schemaVersion:1,preparedAt:new Date().toISOString(),source:{name,sha256},audio,windows,quranVersion:version,geminiCalled:false};
    json(join(folder,'manifest.json'),manifest);return manifest;
  }finally{store.close();}
}

export function recordingReport(store,manifest,{error=null,config=null,models=null,elapsedMs=0}={}){
  const state=store.get(),jobs=store.pipelineJobs(state.sectionId),audioJobs=jobs.filter(j=>j.kind==='audio').sort((a,b)=>a.sequence-b.sequence);
  const textJobs=jobs.filter(j=>j.kind==='text').sort((a,b)=>a.textSequence-b.textSequence);
  const transcript=audioJobs.flatMap(j=>j.transcribed?(j.segments?.length?j.segments:[{text:j.ar||'',language:j.ar?'und':'silence',start:Math.max(0,j.commitFrom),end:j.commitUntil}]).map(s=>({...s,window:j.sequence,status:'transcribed'})):[{text:'[Audio noch nicht transkribiert]',language:'und',start:Math.max(0,j.commitFrom),end:j.commitUntil,window:j.sequence,status:'missing'}]);
  const output=textJobs.flatMap(j=>(j.items||j.draftItems||[{ar:j.sourceAr,de:'[Deutsche Ausgabe noch nicht vorhanden]',complete:false}]).map(item=>({start:j.start,end:j.start+j.duration,sourceLanguage:j.sourceLanguage||'ar',sourceText:item.ar,de:item.de,outputKind:item.outputKind||(j.sourceLanguage==='de'?'original':'translation'),status:j.status==='done'?(item.complete?'provisional':'held'):'pending',quran:item.quran??null,review:j.review?{verdict:j.review.verdict,reason:j.review.reason}:null,textSequence:j.textSequence})));
  const completed=audioJobs.length===manifest.windows&&jobs.length>0&&jobs.every(j=>j.status==='done')&&!store.pipelineJournal(null,state.sectionId).assembly().buffer;
  return {schemaVersion:1,generatedAt:new Date().toISOString(),source:manifest.source,audio:manifest.audio,quranVersion:manifest.quranVersion,mode:'recorded-file-offline',qualityVerified:false,processingComplete:completed,summary:{expectedWindows:manifest.windows,transcribedWindows:audioJobs.filter(j=>j.transcribed).length,textJobs:textJobs.length,publishedTextJobs:textJobs.filter(j=>j.status==='done').length,heldOutput:output.filter(x=>x.status==='held').length,quotes:output.filter(x=>x.quran).length,sourceLanguages:[...new Set(transcript.filter(s=>s.status==='transcribed').map(s=>s.language))]},error,elapsedMs,config,models,transcript,output,pendingSource:store.pipelineJournal(null,state.sectionId).assembly().buffer||''};
}

export function renderReview(report){
  const transcript=report.transcript.map(s=>`<tr><td>${time(s.start)}–${time(s.end)}</td><td>${language(s.language)}${s.status==='missing'?' · FEHLT':''}</td><td dir="auto">${escape(s.text||'[Keine Sprache erkannt]')}</td><td class="notes"></td></tr>`).join('');
  const output=report.output.map(s=>`<tr><td>${time(s.start)}–${time(s.end)}</td><td>${language(s.sourceLanguage)}<br>${escape(s.status)}<br>${s.outputKind==='original'?'Originalrede':s.quran?'Quellenzitat':'Übersetzung'}</td><td dir="auto">${escape(s.sourceText)}</td><td dir="auto">${escape(s.de)}${s.quran?`<p class="source">Qurʾān ${s.quran.surah}:${s.quran.ayah} · ${escape(s.quran.sourceLabel||s.quran.edition)} · ${escape(s.quran.sourceVersion||s.quran.version)}<br>${escape(s.quran.sourceUrl)}<br>${escape(s.quran.sourceLocator)}</p>`:''}${s.review?`<p class="source">${escape(s.review.reason)}</p>`:''}</td><td class="notes"></td></tr>`).join('');
  return `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Prüffassung – ${escape(report.source.name)}</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:32px;color:#172125}h1,h2{line-height:1.2}table{border-collapse:collapse;width:100%;margin:24px 0;table-layout:fixed}td,th{border:1px solid #acb6bd;padding:10px;vertical-align:top;overflow-wrap:anywhere}th{background:#edf1f3;text-align:left}.notes{min-width:100px}.source{font-size:12px;color:#47525a}td[dir=auto]{white-space:pre-wrap}aside{padding:16px;background:#fff2cf}@media print{body{margin:8mm;font-size:10pt}thead{display:table-header-group}tr{break-inside:avoid}h2{break-before:page}}</style><h1>Originalmitschrift und deutsche Ausgabe</h1><p>${escape(report.source.name)} · ${time(report.audio.seconds)} · Erstellt: ${escape(report.generatedAt)}</p><aside><strong>Maschinelle Prüffassung – nicht menschlich geprüft.</strong><p>${report.processingComplete?'Alle gespeicherten Audio- und Textaufträge wurden verarbeitet.':'UNVOLLSTÄNDIG: Die Verarbeitung ist noch nicht abgeschlossen.'} ${report.summary.transcribedWindows}/${report.summary.expectedWindows} Audiofenster transkribiert. ${report.summary.heldOutput} Ausgaben zur Prüfung zurückgehalten.</p><p>Auch bei vollständiger Verarbeitung können gesprochene Wörter fehlen oder falsch erkannt sein. Zeiten der deutschen Ausgabe beziehen sich auf Textgruppen, nicht exakt auf einzelne Sätze. Kein Live-Latenztest; keine lateinische Umschrift.</p>${report.error?`<p>Abbruch: ${escape(report.error)}</p>`:''}</aside><h2>1. Originalmitschrift</h2><table><colgroup><col style="width:13%"><col style="width:13%"><col style="width:54%"><col style="width:20%"></colgroup><thead><tr><th>Zeit</th><th>Sprache</th><th>Erkannter Wortlaut</th><th>Korrektur / Anmerkung</th></tr></thead><tbody>${transcript}</tbody></table><h2>2. Deutsche Ausgabe mit Original und Quellen</h2><p>provisional = vorläufig; held = zurückgehalten; pending = noch nicht fertig. Deutsche Originalrede wird nicht erneut übersetzt. Ein arabisches Zitat und eine anschließend gesprochene deutsche Erklärung bleiben als getrennte Teile erhalten.</p><table><colgroup><col style="width:10%"><col style="width:12%"><col style="width:26%"><col style="width:34%"><col style="width:18%"></colgroup><thead><tr><th>Zeit</th><th>Art / Status</th><th>Original</th><th>Deutsche Ausgabe</th><th>Korrektur / Anmerkung</th></tr></thead><tbody>${output}</tbody></table>${report.pendingSource?`<h2>Noch nicht zugeordneter Originaltext</h2><p dir="auto">${escape(report.pendingSource)}</p>`:''}</html>`;
}

export function saveRecordingReport(folder,report){
  json(join(folder,'result.json'),report);
  const temp=join(folder,'prueffassung.html.tmp');writeFileSync(temp,renderReview(report),'utf8');renameSync(temp,join(folder,'prueffassung.html'));
}

export async function runRecording(folder,{client,config=parallelConfig({...process.env,PILOT_REVIEW:'auto'}),signal,onProgress=()=>{}}={}){
  const manifest=JSON.parse(readFileSync(join(folder,'manifest.json'),'utf8'));
  if(manifest.schemaVersion!==1)throw new Error('Unbekannte Aufnahmeversion.');
  const store=new Store(join(folder,'pipeline.sqlite'));let pipeline,timer,binding,report;
  const began=performance.now(),models={transcribe:client.transcribeModel||client.client?.transcribeModel||'gemini-transcribe-1',translate:client.translateModel,review:client.reviewModel};
  const makeReport=error=>({...recordingReport(store,manifest,{error,config,models,elapsedMs:Math.round(performance.now()-began)}),requestStats:client.requestStats?.()||[]});
  let stop;
  try{
    report=makeReport(null);
    if(report.processingComplete){saveRecordingReport(folder,report);return report;}
    signal?.throwIfAborted();binding=action(store,'retry');
    manifest.geminiCalled=true;manifest.lastAttemptAt=new Date().toISOString();json(join(folder,'manifest.json'),manifest);
    await new Promise((resolveDone,reject)=>{
      let settled=false;
      const finish=error=>{
        if(settled)return;settled=true;clearInterval(timer);
        try{
          const diagnostics=pipeline.diagnostics();pipeline.close();
          store.finishStream(binding.streamId,{...diagnostics,reason:error?'error':'completed'},error||undefined);
          report=makeReport(error);saveRecordingReport(folder,report);resolveDone();
        }catch(error){reject(error);}
      };
      pipeline=new ParallelPipeline({client,journal:store.pipelineJournal(binding.streamId,store.get().sectionId),recover:true,config,onReady:()=>{},onError:finish,onDrain:()=>finish(null)});
      stop=()=>{pipeline.close();finish('Dateitest unterbrochen; derselbe Befehl setzt gespeicherte Aufträge fort.');};
      timer=setInterval(()=>{try{const current=makeReport(null);saveRecordingReport(folder,current);onProgress({...current.summary,rateWaitSeconds:Math.ceil(Math.max(0,...current.requestStats.map(s=>s.waitMs))/1000)});}catch(error){finish(error.message);}},5000);
      signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
    });
    return report;
  }finally{clearInterval(timer);if(stop)signal?.removeEventListener('abort',stop);pipeline?.close();store.close();}
}

async function main(){
  const [mode,input]=process.argv.slice(2);
  if(!['--prepare','--run'].includes(mode)||!input)throw new Error('Aufruf: node pilot/test-recording.mjs --prepare "Audiodatei" oder --run "Testordner"');
  if(mode==='--prepare'){
    const source=resolve(input);if(!statSync(source).isFile())throw new Error('Keine Audiodatei.');
    const folder=resolve('data/recording-tests',`recording-${Date.now()}`);mkdirSync(folder,{recursive:true});
    const pcmFile=join(folder,'input.pcm');
    const converted=spawnSync(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-n','-i',source,'-map','0:a:0','-ac','1','-ar','16000','-c:a','pcm_s16le','-f','s16le',pcmFile],{windowsHide:true,timeout:120000,maxBuffer:1000000});
    if(converted.error||converted.status!==0)throw new Error('Audio konnte nicht dekodiert werden. FFmpeg und Dateipfad prüfen.');
    const pcm=readFileSync(pcmFile),manifest=stageRecording(pcm,folder,{name:basename(source),sha256:digest(readFileSync(source))});
    unlinkSync(pcmFile);
    console.log(JSON.stringify({folder,...manifest},null,2));
    console.log(`Start in eigener PowerShell: node pilot/test-recording.mjs --run "${folder}"`);return;
  }
  try{loadEnvFile('.env.pilot.local');}catch{}
  const folder=resolve(input),manifest=JSON.parse(readFileSync(join(folder,'manifest.json'),'utf8'));
  const db=new QuranStore(process.env.PILOT_QURAN_DB||'data/quran.sqlite',{readOnly:true});let catalog;
  try{catalog=db.catalog(manifest.quranVersion);}finally{db.close();}
  const client=new QuranClient(new ContextClient(),catalog),controller=new AbortController();
  const interrupt=()=>controller.abort();process.once('SIGINT',interrupt);
  console.log('Dateitest: Arabisch + Deutsch, Quellenzitate, separate Übersetzung. Live-Server bleibt unabhängig.');
  try{
    const report=await runRecording(folder,{client,signal:controller.signal,onProgress:s=>console.log(`${s.transcribedWindows}/${s.expectedWindows} Audiofenster · ${s.publishedTextJobs}/${s.textJobs} Textaufträge · ${s.quotes} Quellenzitate · ${s.heldOutput} zur Prüfung${s.rateWaitSeconds?` · API-Wartezeit noch ${s.rateWaitSeconds} s`:""}`)});
    console.log(`${report.processingComplete?'Verarbeitung abgeschlossen':'Verarbeitung unterbrochen'}: ${join(folder,'prueffassung.html')}`);
    if(report.error){console.error(report.error);process.exitCode=1;}
  }finally{process.removeListener('SIGINT',interrupt);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(error=>{console.error(error.message);process.exitCode=1;});
