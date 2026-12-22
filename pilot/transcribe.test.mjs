import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {AudioWindows,TranscribePipeline,selectTranscript,validateTranslation,wav} from './transcribe.mjs';
import {Store} from './store.mjs';
const payload=parts=>({candidates:[{finishReason:'STOP',content:{parts}}]});
const translation=value=>payload([{text:JSON.stringify(value)}]);
const result=(ar,de='Übersetzung.',complete=true)=>({items:[{ar,de,complete}],pendingAr:''});
async function waitFor(fn){for(let i=0;i<100;i++){if(fn())return;await delay(5);}assert.fail('Timeout');}
function setup(client){
  const store=new Store(':memory:');let s=store.get();
  const action=type=>{s=store.get();return store.action('director','test',{type,actionId:randomUUID(),sessionId:s.sessionId,sectionId:s.sectionId});};
  let binding=action('start'),done,error;
  const make=recover=>new TranscribePipeline({client,recover,retryDelayMs:0,journal:store.pipelineJournal(binding.streamId,store.get().sectionId),onReady:()=>{},onDiagnostics:r=>store.updateStream(binding.streamId,s=>{s.diagnostics=r;}),onError:e=>{error=e;store.finishStream(binding.streamId,{...store.get().diagnostics,reason:'error'},e);},onDrain:r=>{done=r;store.finishStream(binding.streamId,r);}});
  const pipeline=make(false);
  return {store,pipeline,action,get done(){return done;},get error(){return error;},retry(){binding=action('retry');error=undefined;return make(true);}};
}
test('PCM windows overlap without gaps, final partial block and WAV size',()=>{
  const windows=[],splitter=new AudioWindows(w=>windows.push(w));const frame=Buffer.alloc(3200);frame.fill(100);
  for(let i=0;i<108;i++)splitter.push(frame);splitter.cut(true);
  assert.equal(windows.length,2);assert.equal(windows[0].duration,10);assert.equal(windows[0].commitUntil,9);assert.equal(windows[1].start,8);assert.equal(windows[1].commitFrom,9);assert.equal(windows[1].commitUntil,10.8);
  const out=wav(windows[1].pcm);assert.equal(out.readUInt32LE(40),89600);assert.equal(out.readUInt32LE(24),16000);
});
test('time ownership retains a crossing word and a genuine repeated word',()=>{
  const answer=payload([{text:'لا لا نوم',audioTranscription:{words:[{word:'لا',startOffset:'0.3s',endOffset:'0.8s'},{word:'لا',startOffset:'0.8s',endOffset:'1.2s'},{word:'نوم',startOffset:'1.2s',endOffset:'2s'}]}}]);
  const selected=selectTranscript(answer,{start:8,duration:3,commitFrom:9,commitUntil:11});assert.equal(selected.text,'لا نوم');
  assert.throws(()=>selectTranscript(payload([{text:'نوم'}]),{start:0,duration:3,commitFrom:0,commitUntil:3}),/Wortzeitstempel/);
});
test('translation rejects omitted source, partial output and final unhandled remainder',()=>{
  assert.throws(()=>validateTranslation(translation(result('الله','Gott.')),'الله لا',false),/Abgleich/);
  assert.throws(()=>validateTranslation(translation({items:[],pendingAr:'الله'}),'الله',true),/Rest/);
  assert.deepEqual(validateTranslation(translation(result('الله لا','Gott nicht',false)),'الله لا',true),result('الله لا','Gott nicht',false));
  assert.throws(()=>validateTranslation({candidates:[{finishReason:'MAX_TOKENS'}]},'الله',true),/vollständig/);
});
test('pause processes exact short tail, persists AR before DE and clears completed audio',async()=>{
  let translated=false;const h=setup({transcribe:async()=>({text:'لا نوم',raw:'لا نوم',words:[]}),translate:async source=>{assert.equal(h.store.get().arabic[0].text,source);translated=true;return result(source,'Kein Schlaf.');}});
  h.pipeline.send(Buffer.alloc(6400));h.pipeline.confirmInputFlush();h.action('pause');h.pipeline.drain();await waitFor(()=>h.done);
  assert.equal(translated,true);assert.equal(h.store.get().lines[0].de,'Kein Schlaf.');assert.equal(h.done.reason,'completed');assert.equal(h.done.audioSeconds,.2);
  assert.equal(h.store.db.prepare('SELECT audio FROM audio_jobs').get().audio,null);h.store.close();
});
test('translation failure is recoverable without retranscribing or duplicating Arabic',async()=>{
  let asrCalls=0,fail=true;const h=setup({transcribe:async()=>{asrCalls++;return {text:'لا نوم',raw:'لا نوم',words:[]};},translate:async source=>{if(fail)throw new Error('Test failure');return result(source);}});
  h.pipeline.send(Buffer.alloc(3200));h.action('pause');h.pipeline.drain();await waitFor(()=>h.error);
  assert.equal(h.store.get().arabic.length,1);assert.equal(h.store.get().lines.length,0);assert.ok(h.store.db.prepare('SELECT audio FROM audio_jobs').get().audio);
  fail=false;h.retry();await waitFor(()=>h.done);assert.equal(asrCalls,1);assert.equal(h.store.get().arabic.length,1);assert.equal(h.store.get().lines.length,1);h.store.close();
});
test('deferred Arabic gets a final translation-only job and incomplete text is held',async()=>{
  const h=setup({transcribe:async()=>({text:'لا',raw:'لا',words:[]}),translate:async(source,context,final)=>final?result(source,'Nicht …',false):{items:[],pendingAr:source}});
  const frame=Buffer.alloc(3200,100);for(let i=0;i<100;i++)h.pipeline.send(frame);
  await waitFor(()=>h.store.pipelineJobs(h.store.get().sectionId)[0]?.status==='done');
  // The actual final overlap may contain no newly owned words.
  h.pipeline.client.transcribe=async()=>({text:'',raw:'لا',words:[]});h.action('pause');h.pipeline.drain();await waitFor(()=>h.done);
  assert.equal(h.store.get().lines.length,1);assert.equal(h.store.get().lines[0].status,'held');assert.equal(h.store.get().arabic.length,1);h.store.close();
});
test('stop aborts pending request and late model result cannot publish',async()=>{
  let release;const h=setup({transcribe:()=>new Promise(resolve=>{release=resolve;}),translate:async source=>result(source)});
  h.pipeline.send(Buffer.alloc(3200));h.pipeline.drain();await waitFor(()=>release);h.action('stop');h.pipeline.close();release({text:'لا',raw:'لا',words:[]});await delay(10);
  assert.equal(h.store.get().lines.length,0);assert.equal(h.store.get().arabic.length,0);h.store.close();
});
test('a disconnect checkpoint saves the current short PCM buffer',()=>{
  const h=setup({transcribe:()=>new Promise(()=>{}),translate:async source=>result(source)});h.pipeline.send(Buffer.alloc(640));h.pipeline.checkpoint();h.pipeline.close();
  assert.equal(h.store.db.prepare('SELECT length(audio) AS bytes FROM audio_jobs').get().bytes,640);h.store.close();
});
