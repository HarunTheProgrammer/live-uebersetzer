import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {stageRecording,runRecording,renderReview,pcmStatistics} from './test-recording.mjs';
import {parallelConfig} from './parallel-pipeline.mjs';
import {Store} from './store.mjs';

const config={...parallelConfig({}),reviewMode:'auto',requestTimeoutMs:1000,reviewTimeoutMs:500};
const folder=()=>mkdtempSync(join(tmpdir(),'recording-test-'));
const remove=path=>{assert.ok(resolve(path).startsWith(resolve(tmpdir())+sep));rmSync(path,{recursive:true,force:true});};
const pcm=seconds=>Buffer.alloc(seconds*32000,30);
const german=(_pcm,job)=>({text:`Harun sagt ja ${job.sequence}.`,segments:[{text:`Harun sagt ja ${job.sequence}.`,language:'de',languageCode:'de-DE',start:job.start,end:job.commitUntil}],words:[]});

test('long recording stages full coverage and a short tail without any API request',()=>{
  const dir=folder();
  try{
    const manifest=stageRecording(pcm(65.5),dir,{name:'test.m4a'});
    assert.equal(manifest.audio.seconds,65.5);assert.equal(manifest.geminiCalled,false);assert.ok(manifest.windows>10);
    const store=new Store(join(dir,'pipeline.sqlite'));
    try{
      const jobs=store.pipelineJobs(store.get().sectionId);assert.equal(jobs.at(-1).commitUntil,65.5);assert.ok(jobs.at(-1).final);
      for(let i=1;i<jobs.length;i++)assert.equal(jobs[i].commitFrom,jobs[i-1].commitUntil);
      assert.equal(jobs[0].commitFrom,-.001);
    }finally{store.close();}
    assert.throws(()=>stageRecording(pcm(1),dir),/bereits/);
  }finally{remove(dir);}
});

test('whole-file processing preserves both source scripts and exports an explicitly unverified review',async()=>{
  const dir=folder();let translated=0;
  try{
    stageRecording(pcm(3),dir,{name:'test.m4a'});
    const report=await runRecording(dir,{config,client:{transcribe:async()=>({text:'قال المعلم. Guten Tag.',segments:[{text:'قال المعلم.',language:'ar',start:0,end:1},{text:'Guten Tag.',language:'de',start:1,end:2}],words:[]}),translate:async source=>{translated++;return {items:[{ar:source,de:'Der Lehrer sagte.',complete:true}]};},review:async(_source,draft)=>({verdict:'pass',reason:'OK',items:draft})}});
    assert.equal(report.processingComplete,true);assert.equal(report.qualityVerified,false);assert.equal(translated,1);
    assert.deepEqual(report.output.map(x=>x.de),['Der Lehrer sagte.','Guten Tag.']);
    assert.deepEqual(report.transcript.map(x=>x.language),['ar','de']);
    const saved=JSON.parse(readFileSync(join(dir,'result.json'),'utf8'));assert.equal(saved.source.name,'test.m4a');
    const html=readFileSync(join(dir,'prueffassung.html'),'utf8');assert.ok(html.includes('قال المعلم.'));assert.match(html,/nicht menschlich geprüft/);
  }finally{remove(dir);}
});

test('failure leaves a partial report; repeating resumes without repeating successful ASR or output',async()=>{
  const dir=folder(),calls=new Map();let failing=true;
  const client={transcribe:async(bytes,job)=>{calls.set(job.sequence,(calls.get(job.sequence)||0)+1);if(job.sequence===2&&failing){const error=new Error('simulated unavailable');error.retryable=false;throw error;}return german(bytes,job);},translate:()=>assert.fail('German translated'),review:()=>assert.fail('German reviewed')};
  try{
    const manifest=stageRecording(pcm(12),dir);
    const failed=await runRecording(dir,{client,config:{...config,asrConcurrency:1}});
    assert.equal(failed.processingComplete,false);assert.ok(failed.transcript.some(s=>s.status==='missing'));assert.match(failed.error,/unavailable/);
    failing=false;const complete=await runRecording(dir,{client,config});
    assert.equal(complete.processingComplete,true);assert.equal(calls.get(1),1);assert.equal(complete.output.length,manifest.windows);
    const previousCalls=[...calls];await runRecording(dir,{client,config});assert.deepEqual([...calls],previousCalls);
  }finally{remove(dir);}
});

test('review HTML escapes speech, filenames and source fields instead of executing markup',()=>{
  const html=renderReview({source:{name:'<script>bad()</script>'},audio:{seconds:2},generatedAt:'test',processingComplete:false,summary:{transcribedWindows:1,expectedWindows:2,heldOutput:1},transcript:[{start:0,end:1,language:'de',text:'<img onerror="bad()">'}],output:[{start:0,end:1,sourceLanguage:'de',sourceText:'<script>',de:'<script>',status:'held',quran:{sourceUrl:'<iframe>',sourceLabel:'<svg>'}}]});
  assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('<iframe>'));assert.ok(html.includes('&lt;script&gt;'));assert.match(html,/UNVOLLSTÄNDIG/);
  assert.throws(()=>pcmStatistics(Buffer.alloc(3200)),/Stille/);
});

test('cancellation saves queued work and prevents a late ASR result from appearing',async()=>{
  const dir=folder(),controller=new AbortController();let release;
  try{
    stageRecording(pcm(2),dir);
    const running=runRecording(dir,{config,signal:controller.signal,client:{transcribe:()=>new Promise(resolve=>{release=resolve;queueMicrotask(()=>controller.abort());}),translate:()=>assert.fail('late translation')}});
    const report=await running;assert.equal(report.processingComplete,false);assert.match(report.error,/unterbrochen/);
    release(german(null,{sequence:1,start:0,commitUntil:2}));await new Promise(resolve=>setTimeout(resolve,10));
    const stored=JSON.parse(readFileSync(join(dir,'result.json'),'utf8'));assert.equal(stored.output.length,0);
  }finally{remove(dir);}
});
