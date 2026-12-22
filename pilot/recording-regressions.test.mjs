import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLanguages} from './languages.mjs';
import {RequestPacing,retryDelay} from './request-pacing.mjs';
import {GeminiTextClient} from './transcribe.mjs';
import {QuranCatalog,GUETE_SOURCE} from './quran-store.mjs';
import {planText} from './parallel-pipeline.mjs';
import {repairRecording} from './repair-recording.mjs';
import {stageRecording,runRecording} from './test-recording.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';

const segment=text=>({text,language:'und',languageCode:'und',start:0,end:4});
test('absent language metadata resolves supported scripts and German cues without rewriting',()=>{
  const input=[segment('الحمد لله رب العالمين'),segment('Wir sind heute hier.'),segment('für die Erinnerung'),segment('Sheikh Abdullah Al Madi'),segment('This is an English sentence.'),{...segment('Wir sind heute hier.'),languageCode:'tr-TR'}];
  const out=resolveLanguages(input);assert.deepEqual(out.map(s=>s.language),['ar','de','de','und','und','und']);
  assert.deepEqual(out.map(s=>s.text),input.map(s=>s.text));assert.equal(out[0].languageEvidence,'arabic-script');
});
test('script switches retain word timings instead of inventing new timing boundaries',()=>{
  const text='قال المعلم Wir sind hier',timedWords=text.split(' ').map((word,i)=>({word,start:i,end:i+1}));
  const out=resolveLanguages([{...segment(text),timedWords}]);
  assert.deepEqual(out.map(s=>[s.language,s.start,s.end]),[['ar',0,2],['de',2,5]]);assert.equal(out.map(s=>s.text).join(' '),text);
});

const verses=[{surah:51,ayah:55,ar:'وذكر فإن الذكرى تنفع المؤمنين'},{surah:13,ayah:28,ar:'الذين آمنوا وتطمئن قلوبهم بذكر الله ألا بذكر الله تطمئن القلوب'},{surah:3,ayah:191,ar:'الذين يذكرون الله قياما وقعودا وعلى جنوبهم ويتفكرون في خلق السماوات والأرض ربنا ما خلقت هذا باطلا سبحانك فقنا عذاب النار'}];
const catalog=()=>new QuranCatalog(verses,verses.map(v=>({...v,de:'Synthetische Testübersetzung.',edition:'guete-ev',version:'test',status:'verified',sourceUrl:GUETE_SOURCE,sourceLocator:'Testfixture'})),'test');
test('verses crossing several former eight-second cuts remain complete and sourced once',()=>{
  const c=catalog();
  for(const verse of verses){
    let state=null,works=[];const words=verse.ar.split(' ');
    for(let i=0;i<words.length;i+=4){const text=words.slice(i,i+4).join(' '),start=i;
      const planned=planText(state,{ar:text,start,duration:4,commitUntil:start+4,segments:[{...segment(text),start,end:start+4}]},false,100,c);state=planned.state;works.push(...planned.works);
    }
    works.push(...planText(state,null,true,100,c).works);
    assert.equal(works.map(w=>w.sourceAr).join(' '),verse.ar);
    const quotes=works.flatMap(w=>c.split(w.sourceAr).filter(p=>p.quran));assert.equal(quotes.length,1);assert.equal(quotes[0].quran.ayah,verse.ayah);
  }
});
test('incomplete verse is flushed at stop or bound without adding unspoken words',()=>{
  const c=catalog(),text='الذين يذكرون الله قياما';
  const job={ar:text,start:0,duration:8,commitUntil:8,segments:[segment(text)]};
  const first=planText(null,job,false,0,c);assert.equal(first.works.length,0);
  const paused=planText(first.state,null,true,0,c);assert.equal(paused.works[0].sourceAr,text);assert.equal(c.split(text)[0].kind,'speech');
  const bounded=planText(first.state,{ar:'',start:8,duration:24,commitUntil:32,segments:[]},false,0,c);assert.equal(bounded.works[0].sourceAr,text);
});
test('one verse-opening word at the old cut is retained for the next window',()=>{
  const c=catalog();
  const first=planText(null,{ar:'الذين',start:0,duration:8,commitUntil:8,segments:[segment('الذين')]},false,0,c);
  assert.equal(first.works.length,0);assert.equal(first.state.buffer,'الذين');
  const ar=verses[1].ar.split(' ').slice(1).join(' ');
  const second=planText(first.state,{ar,start:8,duration:8,commitUntil:16,segments:[{...segment(ar),start:8,end:16}]},true,0,c);
  assert.equal(c.split(second.works[0].sourceAr)[0].quran.ayah,28);
});

test('429 honors server cooldown shared by subsequent requests and preserves model timeouts',async()=>{
  let now=0,calls=0;const times=[],pacing=new RequestPacing({intervalMs:2000,now:()=>now,sleep:async ms=>{now+=ms;},random:()=>0});
  const client=new GeminiTextClient({key:'test-only',pacing,timeoutMs:100,fetchImpl:async(_url,options)=>{
    assert.equal(options.signal.aborted,false);times.push(now);calls++;
    return calls===1?{ok:false,status:429,headers:{get:()=> '90'},json:async()=>({error:{message:'do not echo private details'}})}:{ok:true,json:async()=>({ok:true})};
  }});
  await client.request('model',{},new AbortController().signal);
  await client.request('model',{},new AbortController().signal);
  assert.deepEqual(times,[0,90000,92000]);assert.equal(client.requestStats()[0].rateLimits,1);
  assert.equal(retryDelay({headers:{get:()=>null}},{error:{details:[{'@type':'type.googleapis.com/google.rpc.RetryInfo',retryDelay:'45.5s'}]}}),45500);
});
test('persistent quota error stops after bounded retries without exposing response content',async()=>{
  let now=0,calls=0;const pacing=new RequestPacing({intervalMs:0,now:()=>now,sleep:async ms=>{now+=ms;},random:()=>0});
  const client=new GeminiTextClient({key:'test-only',pacing,fetchImpl:async()=>{calls++;return {ok:false,status:429,json:async()=>({error:{message:'SECRET'}})};}});
  await assert.rejects(client.request('model',{},new AbortController().signal),e=>e.rateLimited&&e.retryable===false&&!e.message.includes('SECRET'));assert.equal(calls,5);
});
test('request cooldown can be cancelled before another provider call',async()=>{
  const pacing=new RequestPacing();pacing.blocked('model',60000,1);
  const c=new AbortController(),pending=pacing.wait('model',c.signal);c.abort();await assert.rejects(pending,/abort/i);
});
test('repair copies original evidence, reuses cached text and retains pending audio',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'repair-recording-')),original=join(folder,'original'),target=join(folder,'retry');
  try{
    stageRecording(Buffer.alloc(12*32000,30),original);
    const db=new DatabaseSync(join(original,'pipeline.sqlite'));
    const first=db.prepare('SELECT id,body FROM audio_jobs ORDER BY sequence LIMIT 1').get();
    const job=JSON.parse(first.body);Object.assign(job,{ar:'Wir sind hier.',transcribed:true,status:'done',assembled:true,segments:[segment('Wir sind hier.')]});
    db.prepare('UPDATE audio_jobs SET body=?,audio=NULL WHERE id=?').run(JSON.stringify(job),first.id);db.close();
    const manifest=readFileSync(join(original,'manifest.json'),'utf8'),result=repairRecording(original,target);
    assert.equal(result.reusedTranscripts,1);assert.ok(result.remainingAudioWindows>0);assert.equal(readFileSync(join(original,'manifest.json'),'utf8'),manifest);
    const copy=new DatabaseSync(join(target,'pipeline.sqlite'));
    const reused=JSON.parse(copy.prepare('SELECT body FROM audio_jobs WHERE id=?').get(first.id).body);assert.equal(reused.ar,job.ar);assert.equal(reused.assembled,false);assert.equal(reused.transcribed,true);copy.close();
    assert.throws(()=>repairRecording(original,target),/neuer/);
    let calls=0;
    const report=await runRecording(target,{client:{transcribe:async(_pcm,next)=>{assert.notEqual(next.id,first.id);calls++;const text='Wir sind wieder hier.';return {text,segments:[{...segment(text),start:next.start,end:next.commitUntil}]};},translate:()=>assert.fail('German must not be translated'),review:()=>assert.fail('German must not be rewritten')}});
    assert.equal(report.processingComplete,true);assert.equal(calls,result.remainingAudioWindows);assert.equal(report.transcript[0].text,job.ar);
  }finally{assert.ok(resolve(folder).startsWith(resolve(tmpdir())+sep));rmSync(folder,{recursive:true,force:true});}
});
