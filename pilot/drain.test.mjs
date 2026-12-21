import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import {tmpdir} from 'node:os';
import vm from 'node:vm';
import {GeminiStream} from './gemini.mjs';
import {Store} from './store.mjs';

function fixture(t,overrides={}){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const key=process.env.GEMINI_API_KEY;process.env.GEMINI_API_KEY='test-placeholder';
  const sent=[],texts=[],reports=[],diagnostics=[];
  class Socket extends EventEmitter{bufferedAmount=0;send(value){sent.push(JSON.parse(value));}close(){}}
  const g=new GeminiStream({WebSocketImpl:Socket,onReady:()=>{},onError:()=>{},onUsage:()=>{},onText:(text,source)=>texts.push({text,source}),onDrain:report=>reports.push(report),onDiagnostics:report=>diagnostics.push(report),...overrides});
  g.ws.emit('message',JSON.stringify({setupComplete:{}}));
  t.after(()=>{g.close();if(key===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=key;});
  return {g,sent,texts,reports,diagnostics,message:content=>g.ws.emit('message',JSON.stringify({serverContent:content}))};
}
test('pause accepts four late sentences beyond the former five-second cutoff',t=>{
  const {g,reports,texts,message}=fixture(t);g.drain();t.mock.timers.tick(6000);
  for(let i=1;i<=4;i++){message({outputTranscription:{text:`Satz ${i}. `}});t.mock.timers.tick(2000);}
  assert.equal(reports.length,0);assert.equal(texts.length,4);t.mock.timers.tick(1000);assert.equal(reports.length,0);
  t.mock.timers.tick(2000);assert.equal(reports.length,1);assert.equal(reports[0].reason,'quiet');
});
test('arriving generated audio extends the drain even without a text event',t=>{
  const {g,reports,message}=fixture(t);g.drain();t.mock.timers.tick(14000);
  message({modelTurn:{parts:[{inlineData:{data:'ignored-audio'}}]}});t.mock.timers.tick(1000);assert.equal(reports.length,0);
  t.mock.timers.tick(4000);assert.equal(reports.length,1);
});
test('continuous output is bounded at 45 seconds; remaining text is reported',t=>{
  const {g,reports,message}=fixture(t);g.drain();
  for(let i=0;i<11;i++){t.mock.timers.tick(4000);message({outputTranscription:{text:' noch ein Teil'}});}
  assert.equal(reports.length,0);t.mock.timers.tick(1000);assert.equal(reports.length,1);assert.equal(reports[0].reason,'timeout');assert.ok(reports[0].pendingOutput.includes('noch ein Teil'));
});
test('rest without punctuation is retained, independently for Arabic and German',t=>{
  const {g,reports,texts,diagnostics,message}=fixture(t);
  message({inputTranscription:{text:'آخر عبارة'},outputTranscription:{text:'Der letzte Satz ohne Punkt'}});
  assert.equal(texts.length,0);assert.equal(diagnostics.at(-1).pendingOutput,'Der letzte Satz ohne Punkt');
  g.drain();t.mock.timers.tick(15000);assert.equal(reports[0].pendingInput,'آخر عبارة');assert.equal(reports[0].pendingOutput,'Der letzte Satz ohne Punkt');
});
test('sentence punctuation before a closing quote is recognized',t=>{
  const {message,texts}=fixture(t);message({outputTranscription:{text:'Er sagte: „Es gilt nicht.“'}});
  assert.equal(texts.length,1);assert.equal(texts[0].text,'Er sagte: „Es gilt nicht.“');
});
test('explicit stop cancels drain timers and ignores later provider messages',t=>{
  const {g,reports,texts,message}=fixture(t);g.drain();g.close();message({outputTranscription:{text:'Zu spät.'}});t.mock.timers.tick(60000);
  assert.equal(reports.length,0);assert.equal(texts.length,0);
});
test('diagnostics distinguish audio, non-silent signal and the two transcript channels',t=>{
  const {g,message}=fixture(t);g.send(Buffer.alloc(3200));const first=g.diagnostics();assert.equal(first.audioSeconds,.1);assert.equal(first.lastSignalAt,null);
  t.mock.timers.tick(1000);const samples=Buffer.alloc(3200);for(let i=0;i<3200;i+=2)samples.writeInt16LE(1000,i);g.send(samples);g.confirmInputFlush();
  t.mock.timers.tick(1000);message({inputTranscription:{text:'نص.'}});t.mock.timers.tick(1000);message({outputTranscription:{text:'Text.'}});
  const d=g.diagnostics();assert.equal(d.audioFrames,2);assert.equal(d.audioSeconds,.2);assert.ok(d.lastSignalAt);assert.ok(d.inputFlushAt);assert.ok(d.lastOutputAt>d.lastInputAt);assert.ok(d.lastInputAt>d.lastAudioAt);
});
test('worklet flush preserves a short final packet once and stops further capture',()=>{
  let Processor;const packets=[];
  vm.runInNewContext(readFileSync(new URL('../public/pcm-worklet.js',import.meta.url),'utf8'),{AudioWorkletProcessor:class{port={postMessage:p=>packets.push(p)};},registerProcessor:(name,p)=>{Processor=p;}});
  const worklet=new Processor();worklet.process([[Float32Array.of(.25,-.25,.5)]]);assert.equal(packets.length,0);
  worklet.port.onmessage({data:{type:'flush'}});assert.equal(packets[0].bytes.byteLength,6);assert.equal(packets[1].type,'flushed');
  worklet.process([[new Float32Array(1600)]]);worklet.port.onmessage({data:{type:'flush'}});assert.equal(packets.filter(p=>p.bytes).length,1);
});

const command=(s,type,extra={})=>({actionId:crypto.randomUUID(),sessionId:s.get().sessionId,sectionId:s.get().sectionId,type,...extra});
function started(s){const result=s.action('director','d',command(s,'start'));s.updateStream(result.streamId,x=>{x.transport='ready';});return result.streamId;}
test('unpunctuated tail becomes a held line; only the moderator can release it',()=>{
  const s=new Store(':memory:');try{
    const streamId=started(s);s.action('director','d',command(s,'pause'));s.finishStream(streamId,{reason:'quiet',pendingOutput:'Nur intern prüfen',pendingInput:'سياق داخلي'});
    const reader=s.snapshot('reader','gemini');assert.equal(reader.lines[0].de,'Wird geprüft');assert.equal(reader.diagnostics,undefined);assert.equal(reader.reports,undefined);assert.ok(!JSON.stringify(reader).includes('Nur intern'));
    const line=s.get().lines[0];assert.equal(line.incomplete,true);assert.throws(()=>s.action('reader','r',command(s,'release',{expectedVersion:1}),line.id),e=>e.status===403);
    s.action('moderator','m',command(s,'release',{expectedVersion:1}),line.id);assert.equal(s.snapshot('reader','gemini').lines[0].de,'Nur intern prüfen');
    assert.equal(s.finishStream(streamId,{pendingOutput:'Doppelt'}),false);assert.equal(s.get().lines.length,1);
    started(s);assert.equal(s.get().lines[0].de,'Nur intern prüfen');assert.equal(s.snapshot('moderator','gemini').reports[0].pendingOutput,'Nur intern prüfen');
  }finally{s.close();}
});
test('stop preserves pending diagnostics privately but never republishes late output',()=>{
  const s=new Store(':memory:');try{
    const id=started(s);s.updateStream(id,x=>{x.diagnostics={pendingOutput:'Privater Rest',pendingInput:'Arabisch'};});s.action('moderator','m',command(s,'stop'));
    assert.deepEqual(s.snapshot('reader','gemini').lines,[]);assert.ok(!JSON.stringify(s.snapshot('reader','gemini')).includes('Privater Rest'));
    assert.equal(s.finishStream(id,{pendingOutput:'Zu spät'}),false);assert.equal(s.get().lines.length,1);assert.equal(s.get().reports[0].reason,'stopped');
  }finally{s.close();}
});
test('pending fragments survive a database reopen and are recovered only once',()=>{
  const folder=mkdtempSync(join(tmpdir(),'pilot-tail-'));let s=new Store(join(folder,'test.sqlite'));
  try{
    const id=started(s);s.updateStream(id,x=>{x.diagnostics={pendingOutput:'Noch nicht abgeschlossen',pendingInput:'باقي'};});s.close();s=new Store(join(folder,'test.sqlite'));
    assert.equal(s.get().lines[0].status,'held');assert.equal(s.get().lines[0].de,'Noch nicht abgeschlossen');assert.equal(s.get().reports[0].reason,'restart');
    s.close();s=new Store(join(folder,'test.sqlite'));assert.equal(s.get().lines.length,1);
  }finally{s.close();const rel=relative(resolve(tmpdir()),resolve(folder));assert.ok(rel.startsWith('pilot-tail-')&&!rel.includes('..'));rmSync(folder,{recursive:true,force:true});}
});
