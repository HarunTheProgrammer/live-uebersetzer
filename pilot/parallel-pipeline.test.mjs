import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from './store.mjs';
import {ParallelPipeline,parallelConfig,planText} from './parallel-pipeline.mjs';
import {ContextClient,reviewMode,validateReview} from './context-client.mjs';

const translation=(ar,de=`DE ${ar}`,complete=true)=>({items:[{ar,de,complete}],pendingAr:''});
const payload=value=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]});
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function until(fn){for(let i=0;i<500;i++){if(fn())return;await delay(3);}assert.fail('Timeout waiting for pipeline');}
function harness(client={},options={}){
  const store=new Store(options.file||':memory:');let binding,done,error;
  const action=type=>{const s=store.get();return store.action('director','test',{type,actionId:randomUUID(),sessionId:s.sessionId,sectionId:s.sectionId});};
  binding=action(options.recover?'retry':'start');
  const journal=store.pipelineJournal(binding.streamId,store.get().sectionId);
  const defaults={transcribe:async(_,j)=>({text:`سطر ${j.start}.`,raw:'',words:[]}),translate:async source=>translation(source),review:async(source,draft)=>({verdict:'pass',reason:'Kein Befund.',items:draft})};
  const p=new ParallelPipeline({journal,recover:options.recover,client:{...defaults,...client},config:{...parallelConfig({}),reviewMode:'auto',requestTimeoutMs:500,reviewTimeoutMs:100,...options.config},onReady:()=>{},onDiagnostics:r=>store.updateStream(binding.streamId,s=>{s.diagnostics=r;}),onError:e=>{error=e;store.finishStream(binding.streamId,p.diagnostics(),e);},onDrain:r=>{done=r;store.finishStream(binding.streamId,r);}});
  const add=n=>p.enqueue({pcm:Buffer.alloc(640),start:n*4,duration:4,commitFrom:n*4,commitUntil:n*4+4,final:false});
  return {store,p,journal,add,action,get done(){return done;},get error(){return error;}};
}

test('review defaults and malformed values cannot enable automation',()=>{
  for(const value of [undefined,'','on','of','AUTO','perhaps'])assert.equal(reviewMode(value),'off');
  assert.equal(reviewMode('auto'),'auto');assert.equal(reviewMode('suggest'),'suggest');
  assert.equal(parallelConfig({PILOT_TEXT_CONCURRENCY:'1000'}).textConcurrency,3);
});

test('Arabic sentence carry has exact coverage, bounded grouping and final flush',()=>{
  let planned=planText(null,{ar:'الله لا',start:0,duration:4,commitFrom:0,commitUntil:4,capturedAt:100},false,100);
  assert.equal(planned.works.length,0);
  planned=planText(planned.state,{ar:'إله إلا هو. لا نوم',start:4,duration:4,commitFrom:4,commitUntil:8},false,200);
  assert.equal(planned.works[0].sourceAr,'الله لا إله إلا هو.');assert.equal(planned.state.buffer,'لا نوم');
  const final=planText(planned.state,null,true,300);assert.equal(final.works[0].sourceAr,'لا نوم');assert.equal(final.state.buffer,'');
  assert.deepEqual(final.works[0].contextAr,['الله لا إله إلا هو.']);
});

test('ASR continues during slow German calls, text calls overlap, publication stays ordered',async()=>{
  const translations=new Map(),reviews=new Map();let asr=0;
  const h=harness({transcribe:async(_,j)=>{asr++;return {text:`سطر ${j.start}.`,words:[]};},translate:source=>{const d=defer();translations.set(source,d);return d.promise;},review:(source,draft)=>{const d=defer();reviews.set(source,{...d,draft});return d.promise;}});
  try{
    h.add(0);await until(()=>translations.size===1);h.add(1);h.add(2);
    await until(()=>translations.size===3);assert.equal(asr,3);assert.equal(h.p.diagnostics().textActive,3);
    assert.equal(h.store.snapshot('reader','gemini').lines.length,0);
    for(const source of ['سطر 4.','سطر 8.','سطر 0.'])translations.get(source).resolve(translation(source));
    await until(()=>reviews.size===3);
    for(const source of ['سطر 4.','سطر 8.'])reviews.get(source).resolve({verdict:'pass',reason:'OK',items:reviews.get(source).draft});
    await delay(8);assert.equal(h.store.get().lines.length,0);
    reviews.get('سطر 0.').resolve({verdict:'rewrite',reason:'Bezug geklärt.',items:[{ar:'سطر 0.',de:'Überarbeitete erste Zeile.',complete:true}]});
    h.p.drain();await until(()=>h.done);
    assert.deepEqual(h.store.get().lines.map(l=>l.de),['Überarbeitete erste Zeile.','DE سطر 4.','DE سطر 8.']);
    assert.equal(h.p.diagnostics().queued,0);
    assert.ok(!JSON.stringify(h.store.snapshot('reader','gemini')).includes('Bezug geklärt'));
  }finally{h.p.close();h.store.close();}
});

test('silence advances the carry deadline and a long word is never split',()=>{
  const first=planText(null,{ar:'لا نوم',start:0,duration:4,commitFrom:0,commitUntil:4,capturedAt:100},false,100);
  const quiet=planText(first.state,{ar:'',start:4,duration:4,commitFrom:4,commitUntil:8},false,200);
  assert.equal(quiet.works[0].sourceAr,'لا نوم');assert.equal(quiet.state.buffer,'');
  const word='س'.repeat(600);const long=planText(null,{ar:word,start:0,duration:4,commitUntil:4},false,100);assert.equal(long.works[0].sourceAr,word);assert.equal(long.works.length,1);
});

test('out-of-order recognition is assembled in audio order',async()=>{
  const first=defer();const h=harness({transcribe:async(_,j)=>j.start===0?first.promise:{text:'ثان.',words:[]}});
  try{h.add(0);h.add(1);await until(()=>h.p.jobs.some(j=>j.start===4&&j.transcribed));assert.equal(h.store.get().arabic.length,0);
    first.resolve({text:'أول.',words:[]});h.p.drain();await until(()=>h.done);assert.deepEqual(h.store.get().arabic.map(a=>a.text),['أول.','ثان.']);
  }finally{h.p.close();h.store.close();}
});

test('review timeout holds text; late AI cannot overwrite a human correction',async()=>{
  const late=defer();const h=harness({review:()=>late.promise},{config:{reviewTimeoutMs:15}});
  try{
    h.add(0);h.p.drain();await until(()=>h.done);
    let line=h.store.get().lines[0];assert.equal(line.status,'held');assert.equal(h.store.snapshot('reader','gemini').lines[0].de,'Wird geprüft');
    const s=h.store.get();h.store.action('moderator','m',{actionId:randomUUID(),sessionId:s.sessionId,sectionId:s.sectionId,type:'correct',expectedVersion:line.version,de:'Menschlich geprüft.',reason:'Mit Ton abgeglichen.'},line.id);
    late.resolve({verdict:'rewrite',reason:'Spät',items:[{ar:'سطر 0.',de:'Späte KI-Fassung.',complete:true}]});await delay(10);
    line=h.store.get().lines[0];assert.equal(line.de,'Menschlich geprüft.');assert.equal(line.status,'corrected');
  }finally{h.p.close();h.store.close();}
});

test('suggest mode keeps rewrite private and uncertainty always holds the line',async()=>{
  for(const verdict of ['rewrite','uncertain']){
    const h=harness({review:async(source)=>({verdict,reason:'Hinweis.',items:[{ar:source,de:'KI-Vorschlag.',complete:true}]})},{config:{reviewMode:'suggest'}});
    try{h.add(0);h.p.drain();await until(()=>h.done);const line=h.store.get().lines[0];assert.equal(line.de,'DE سطر 0.');assert.equal(line.status,verdict==='uncertain'?'held':'live');assert.ok(!JSON.stringify(h.store.snapshot('reader','gemini')).includes('KI-Vorschlag'));}
    finally{h.p.close();h.store.close();}
  }
});

test('stop aborts concurrent review and late responses cannot create lines',async()=>{
  const late=defer();let called=false;const h=harness({review:()=>{called=true;return late.promise;}});
  try{h.add(0);await until(()=>called);h.action('stop');h.p.close();late.resolve({verdict:'pass',reason:'',items:translation('سطر 0.').items});await delay(10);assert.equal(h.store.get().lines.length,0);}
  finally{h.store.close();}
});

test('assembly transaction rollback leaves audio and source ownership recoverable',async()=>{
  const h=harness();h.p.close();
  try{
    const job=h.journal.create({kind:'audio',sequence:1,status:'transcribed',transcribed:true,ar:'نص.',pcm:Buffer.alloc(640)});
    const save=h.store.save;h.store.save=()=>{throw new Error('disk failure');};
    assert.throws(()=>h.journal.assemble(job,{buffer:'',context:['نص.'],textSequence:1},[{kind:'text',sequence:2,textSequence:1,sourceAr:'نص.',status:'queued'}]),/disk failure/);
    h.store.save=save;assert.equal(h.journal.list().length,1);assert.equal(h.journal.audio(job.id).length,640);assert.equal(h.store.get().arabic.length,0);assert.equal(h.journal.assembly().textSequence,0);
  }finally{h.store.close();}
});

test('restart resumes text work without retranscription or duplicated Arabic',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'parallel-recover-'));const file=join(folder,'db.sqlite');let h;
  try{
    h=harness({translate:()=>new Promise(()=>{})},{file});h.add(0);await until(()=>h.p.jobs.some(j=>j.status==='translating'));h.p.close();await delay(5);h.store.close();
    let asr=0;h=harness({transcribe:async()=>{asr++;throw new Error('should not transcribe');}},{file,recover:true});
    await until(()=>h.done);assert.equal(asr,0);assert.equal(h.store.get().arabic.length,1);assert.equal(h.store.get().lines.length,1);
  }finally{h?.p.close();h?.store.close();rmSync(folder,{recursive:true,force:true});}
});

test('a short final PCM block and pending source are processed on Pause',async()=>{
  let bytes=0;const h=harness({transcribe:async pcm=>{bytes+=pcm.length;return {text:'لا نوم',words:[]};}});
  try{h.p.send(Buffer.alloc(640));h.p.confirmInputFlush();h.action('pause');h.p.drain();await until(()=>h.done);assert.equal(bytes,640);assert.equal(h.store.get().lines[0].de,'DE لا نوم');assert.equal(h.journal.assembly().buffer,'');}
  finally{h.p.close();h.store.close();}
});

test('restart can recover an Arabic carry even when all audio jobs are marked done',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'parallel-carry-'));const file=join(folder,'db.sqlite');let h;
  try{
    h=harness({transcribe:async()=>({text:'لا نوم',words:[]})},{file});h.add(0);await until(()=>h.journal.assembly().buffer==='لا نوم');
    assert.ok(h.journal.list().every(j=>j.status==='done'));h.p.close();await delay(5);h.store.close();
    h=harness({}, {file,recover:true});await until(()=>h.done);assert.equal(h.store.get().lines[0].de,'DE لا نوم');assert.equal(h.journal.assembly().buffer,'');
  }finally{h?.p.close();h?.store.close();rmSync(folder,{recursive:true,force:true});}
});

test('review validation forbids source additions, unmarked rewrites and fragment promotion',()=>{
  const draft=translation('لا نوم','Kein Schlaf.',false).items;
  assert.throws(()=>validateReview(payload({items:[{ar:'لا نوم نعم',de:'x',complete:true}],pendingAr:'',verdict:'rewrite',reason:''}),'لا نوم',draft),/Abgleich/);
  assert.throws(()=>validateReview(payload({items:[{ar:'لا نوم',de:'Anders.',complete:true}],pendingAr:'',verdict:'pass',reason:''}),'لا نوم',draft),/Unmarkierte/);
  const checked=validateReview(payload({items:[{ar:'لا نوم',de:'Kein Schlaf.',complete:true}],pendingAr:'',verdict:'pass',reason:''}),'لا نوم',draft);assert.equal(checked.items[0].complete,false);
});

test('Helium requests use structured output and minimal thinking without sampling overrides',async()=>{
  const requests=[];const client=new ContextClient({key:'test-only',translateModel:'gemini-helium',reviewModel:'gemini-helium',fetchImpl:async(url,options)=>{
    const body=JSON.parse(options.body);requests.push({url,body});const review=body.generationConfig.responseSchema.properties.verdict;
    return {ok:true,json:async()=>payload({...translation('لا نوم','Kein Schlaf.'),...(review?{verdict:'pass',reason:'OK'}:{})})};
  }});
  const signal=new AbortController().signal;const result=await client.translate('لا نوم',[],true,signal);await client.review('لا نوم',result.items,{before:[],after:''},signal);
  assert.equal(requests.length,2);for(const r of requests){assert.match(r.url,/gemini-helium/);assert.equal(r.body.generationConfig.thinkingConfig.thinkingLevel,'MINIMAL');assert.equal(r.body.generationConfig.temperature,undefined);assert.equal(r.body.generationConfig.responseMimeType,'application/json');}
});

test('sustained input has bounded parallel work when each text call is slower than arrival',async()=>{
  let textActive=0,maxActive=0;const h=harness({translate:async source=>{textActive++;maxActive=Math.max(maxActive,textActive);await delay(40);textActive--;return translation(source);},review:async(source,draft)=>{await delay(12);return {items:draft,verdict:'pass',reason:''};}});
  try{for(let n=0;n<24;n++){h.add(n);await delay(22);}h.p.drain();await until(()=>h.done||h.error);assert.equal(h.error,undefined);assert.equal(h.store.get().lines.length,24);assert.ok(maxActive>=2&&maxActive<=3);assert.equal(h.p.diagnostics().queued,0);}
  finally{h.p.close();h.store.close();}
});
