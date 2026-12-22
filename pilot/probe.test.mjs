import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=ts.transpileModule(readFileSync(new URL('../src/lib/pilot-probe.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(setup=Promise.resolve()){
  let samples,ended;let closed=0,connections=0;
  class Audio{
    async prepare(device,channel,level,onEnded,onSamples){samples=onSamples;ended=onEnded;await setup;return `${device} / ${channel}`;}
    connect(){connections++;throw new Error('Probe must not connect to a server');}
    close(){closed++;}
  }
  const exports={};vm.runInNewContext(source,{exports,require:()=>({PilotAudio:Audio}),Blob,setTimeout,clearTimeout});
  return {...exports,sample:chunk=>samples(chunk),end:()=>ended(),closed:()=>closed,connections:()=>connections};
}
test('probe WAV preserves PCM bytes, mono rate, silence and clipping statistics',async()=>{
  const {probeWav}=fixture();const chunk=new ArrayBuffer(8),data=new DataView(chunk);
  [-32768,32767,0,16384].forEach((value,i)=>data.setInt16(i*2,value,true));
  const result=probeWav([chunk]);const bytes=Buffer.from(await result.blob.arrayBuffer());
  assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.readUInt32LE(4),44);assert.equal(bytes.readUInt16LE(22),1);assert.equal(bytes.readUInt32LE(24),16000);assert.equal(bytes.readUInt32LE(40),8);
  assert.deepEqual(bytes.subarray(44),Buffer.from(chunk));assert.equal(result.seconds,4/16000);assert.equal(result.peak,1);assert.equal(result.clippedPercent,50);
  assert.equal(probeWav([new ArrayBuffer(3200)]).rms,0);assert.throws(()=>probeWav([new ArrayBuffer(3)]));
});
test('probe collects exactly eight seconds without a backend connection',async()=>{
  const f=fixture(),progress=[];let ready;const started=new Promise(resolve=>{ready=resolve;});const pending=f.recordProbe('Razer',0,(seconds)=>{progress.push(seconds);ready();},new AbortController().signal);
  await started;for(let i=0;i<80;i++)f.sample(new ArrayBuffer(3200));const result=await pending;
  assert.equal(result.seconds,8);assert.equal(result.blob.size,256044);assert.equal(result.info,'Razer / 0');assert.ok(f.closed()>0);assert.equal(f.connections(),0);assert.equal(progress[0],0);
});
test('probe cancellation and microphone loss close the input and reject',async()=>{
  const f=fixture(),controller=new AbortController();let ready;let started=new Promise(resolve=>{ready=resolve;});const cancelled=f.recordProbe('Razer',0,()=>ready(),controller.signal);await started;controller.abort();await assert.rejects(cancelled,/abgebrochen/);assert.ok(f.closed()>0);
  const g=fixture();started=new Promise(resolve=>{ready=resolve;});const lost=g.recordProbe('Razer',0,()=>ready(),new AbortController().signal);await started;g.end();await assert.rejects(lost,/unterbrochen/);assert.ok(g.closed()>0);
});
test('probe can be cancelled while microphone permission is pending',async()=>{
  let release;const f=fixture(new Promise(resolve=>{release=resolve;})),controller=new AbortController();
  const pending=f.recordProbe('Razer',0,()=>{},controller.signal);controller.abort();await assert.rejects(pending,/abgebrochen/);assert.ok(f.closed()>0);release();
});
test('probe reports a stalled audio stream and closes the microphone',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const f=fixture();let ready;const started=new Promise(resolve=>{ready=resolve;});
  const pending=f.recordProbe('Razer',0,()=>ready(),new AbortController().signal);await started;t.mock.timers.tick(12000);await assert.rejects(pending,/Nicht genug Audiodaten/);assert.ok(f.closed()>0);
});
