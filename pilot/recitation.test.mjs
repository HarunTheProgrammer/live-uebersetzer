import test from 'node:test';
import assert from 'node:assert/strict';
import {runRecitation,inspectPcm,assessRecitation} from './test-recitation.mjs';
import {QuranCatalog} from './quran-store.mjs';
import {QuranClient} from './quran-client.mjs';
import {parallelConfig} from './parallel-pipeline.mjs';

const ar='ولم يكن له كفوا أحد',de='Synthetic source fixture.';
const catalog=new QuranCatalog([{surah:112,ayah:4,ar}],[{surah:112,ayah:4,de,status:'verified',edition:'guete-ev',version:'test',sourceUrl:'https://gueteverein.de/'}],'test');
const pcm=Buffer.alloc(640);pcm.writeInt16LE(1000,0);
const options={expected:{ar,de},pace:false,config:{...parallelConfig({}),reviewMode:'auto',requestTimeoutMs:20,reviewTimeoutMs:20},timeoutMs:1000};

test('recorded test passes only with actual transcript and exact published quote',async()=>{
  let asrCalls=0;
  const client=new QuranClient({transcribe:async()=>{asrCalls++;return {text:ar,words:[]};},translate(){assert.fail('quote translated by model');},review(){assert.fail('quote rewritten by model');}},catalog);
  const result=await runRecitation(pcm,{...options,client});
  assert.equal(result.passed,true);assert.equal(result.sourceMatches,true);assert.equal(result.exactQuotePublished,true);assert.equal(asrCalls,1);
  assert.equal(result.diagnostics.audioBytes,pcm.length);assert.equal(result.diagnostics.reason,'completed');
});
test('missing ASR words and model failure produce failure instead of a false success',async()=>{
  const omitted=await runRecitation(pcm,{...options,client:{transcribe:async()=>({text:'',words:[]})}});assert.equal(omitted.passed,false);assert.equal(omitted.sourceMatches,false);
  const failed=await runRecitation(pcm,{...options,client:{transcribe:async()=>{throw new Error('test failure');}}});assert.equal(failed.passed,false);assert.equal(failed.error,'test failure');assert.ok(failed.diagnostics.jobs.some(j=>j.status==='failed'));
});
test('cancellation and deadline close stalled requests',async()=>{
  const controller=new AbortController();controller.abort();
  const aborted=await runRecitation(pcm,{...options,signal:controller.signal,client:{}});assert.equal(aborted.passed,false);assert.match(aborted.error,/abgebrochen/);
  const stalled=await runRecitation(pcm,{...options,timeoutMs:15,client:{transcribe:()=>new Promise(()=>{})}});assert.equal(stalled.passed,false);assert.match(stalled.error,/Gesamtzeitlimit/);
});
test('duplicate or held output cannot be reported as a successful quote',()=>{
  const line={de,status:'live',quran:{surah:112,ayah:4}};
  assert.equal(assessRecitation({arabic:[{text:ar}],lines:[line,line]},{ar,de}).passed,false);
  assert.equal(assessRecitation({arabic:[{text:ar}],lines:[{...line,status:'held'}]},{ar,de}).passed,false);
});
test('audio checks reject silence and preserve short final windows',()=>{
  assert.throws(()=>inspectPcm(Buffer.alloc(640)),/Stille/);assert.throws(()=>inspectPcm(Buffer.alloc(5)),/PCM16/);
  const result=inspectPcm(pcm);assert.equal(result.seconds,.02);assert.equal(result.windows.at(-1).commitUntil,.02);assert.ok(result.rms>0);
});
