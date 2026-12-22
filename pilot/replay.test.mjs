import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function module(name,extra={}){const exports={};const source=ts.transpileModule(readFileSync(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(source,{exports,setTimeout,clearTimeout,...extra});return exports;}
const pcm=module('pilot-pcm');
const probe=module('pilot-probe',{Blob,require:()=>({})});
test('gain preserves original samples and uses bounded PCM16 without wrapping',()=>{
  const original=new ArrayBuffer(8),data=new DataView(original);[1000,-1000,30000,-30000].forEach((value,i)=>data.setInt16(i*2,value,true));
  const zero=pcm.amplifyPcm(original,0);assert.deepEqual(Buffer.from(zero.bytes),Buffer.from(original));
  const boosted=pcm.amplifyPcm(original,12),view=new DataView(boosted.bytes);
  assert.equal(view.getInt16(0,true),3981);assert.equal(view.getInt16(2,true),-3981);assert.equal(view.getInt16(4,true),32767);assert.equal(view.getInt16(6,true),-32768);assert.equal(boosted.clipped,2);assert.equal(data.getInt16(0,true),1000);
  assert.throws(()=>pcm.amplifyPcm(original,19));assert.throws(()=>pcm.amplifyPcm(original,NaN));
});
test('WAV replay imports exact raw samples and rejects a different rate or broken file',async()=>{
  const original=new ArrayBuffer(3200);new DataView(original).setInt16(42,1234,true);
  const wav=await probe.probeWav([original]).blob.arrayBuffer();assert.deepEqual(Buffer.from(pcm.readPcmWav(wav)),Buffer.from(original));
  const other=wav.slice(0);new DataView(other).setUint32(24,48000,true);assert.throws(()=>pcm.readPcmWav(other));assert.throws(()=>pcm.readPcmWav(wav.slice(0,-2)));
});
function audioFixture(){
  const sockets=[];
  class Socket{static OPEN=1;readyState=1;bufferedAmount=0;sent=[];constructor(){sockets.push(this);}send(data){this.sent.push(data);}close(){this.readyState=3;}}
  const {PilotAudio}=module('pilot-audio',{require:()=>pcm,WebSocket:Socket,location:{protocol:'http:',host:'localhost:3012'}});
  return {audio:new PilotAudio(),sockets};
}
async function connect(f){const ready=f.audio.connect({sessionId:'s',sectionId:'x',streamId:'y'},()=>{});const ws=f.sockets[0];ws.onopen();ws.onmessage({data:JSON.stringify({type:'ready'})});await ready;return ws;}
test('recorded PCM is paced in 100 ms packets and finishes with an acknowledged barrier',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const f=audioFixture(),ws=await connect(f);const original=new ArrayBuffer(3206);new DataView(original).setInt16(3204,1400,true);
  const play=f.audio.play(original,()=>{});assert.equal(ws.sent.length,2);assert.equal(ws.sent[1].byteLength,3200);
  t.mock.timers.tick(100);await Promise.resolve();assert.equal(ws.sent.length,3);assert.equal(ws.sent[2].byteLength,6);t.mock.timers.tick(1);await play;
  assert.deepEqual(Buffer.concat(ws.sent.slice(1).map(value=>Buffer.from(value))),Buffer.from(original));
  const finished=f.audio.finishInput();assert.equal(JSON.parse(ws.sent.at(-1)).type,'flush');ws.onmessage({data:JSON.stringify({type:'flushed'})});assert.equal(await finished,true);f.audio.close();
});
test('stop prevents remaining recorded audio from being sent',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const f=audioFixture(),ws=await connect(f),play=f.audio.play(new ArrayBuffer(6400),()=>{});f.audio.pause();t.mock.timers.tick(100);await assert.rejects(play,/beendet/);assert.equal(ws.sent.length,2);f.audio.close();
});
