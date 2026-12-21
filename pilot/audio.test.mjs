import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {GeminiStream,instruction} from './gemini.mjs';

test('worklet emits exactly 100ms mono PCM16 little endian without clipping overflow',()=>{
  let Processor;const packets=[];
  vm.runInNewContext(readFileSync(new URL('../public/pcm-worklet.js',import.meta.url),'utf8'),{AudioWorkletProcessor:class{port={postMessage:p=>packets.push(p)};},registerProcessor:(name,p)=>{Processor=p;}});
  const p=new Processor();p.process([[Float32Array.from([-2,-1,0,1,2,...new Array(1594).fill(.25)])]]);assert.equal(packets.length,0);p.process([[Float32Array.of(0)]]);
  assert.equal(packets.length,1);const bytes=packets[0].bytes;assert.equal(bytes.byteLength,3200);
  const view=new DataView(bytes);assert.deepEqual([0,2,4,6,8].map(i=>view.getInt16(i,true)),[-32768,-32768,0,32767,32767]);assert.ok(packets[0].level>0);
});
test('Gemini setup, independent text channels, ignored audio and no turnComplete segmentation',()=>{
  process.env.GEMINI_API_KEY='test-placeholder';const sent=[],texts=[],errors=[];
  class Socket extends EventEmitter{bufferedAmount=0;send(value){sent.push(JSON.parse(value));}close(){}}
  const g=new GeminiStream({WebSocketImpl:Socket,onReady:()=>{},onText:(text,source)=>texts.push({text,source}),onError:e=>errors.push(e),onUsage:()=>{},onDrain:()=>{}});
  const socket=g.ws;
  try{
    socket.emit('open');const setup=sent[0].setup;assert.equal(setup.generationConfig.translationConfig.echoTargetLanguage,false);assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,'Kore');assert.equal(setup.tools,undefined);
    socket.emit('message',JSON.stringify({setupComplete:{}}));g.send(Buffer.alloc(3200));assert.equal(sent[1].realtimeInput.audio.mimeType,'audio/pcm;rate=16000');
    socket.emit('message',JSON.stringify({serverContent:{inputTranscription:{text:'نص عربي.'},outputTranscription:{text:'Das gilt'},turnComplete:true,modelTurn:{parts:[{inlineData:{data:'ignored'}}]}}}));
    assert.deepEqual(texts,[{text:'نص عربي.',source:'ar'}]);
    socket.emit('message',JSON.stringify({serverContent:{outputTranscription:{text:' nicht. Noch ein Satz. Rest'}}}));assert.deepEqual(texts.slice(1).map(t=>t.text),['Das gilt nicht.','Noch ein Satz.']);
    g.drain();assert.equal(sent.at(-1).realtimeInput.audioStreamEnd,true);g.send(Buffer.alloc(3200));assert.equal(sent.length,3);assert.equal(errors.length,0);
  }finally{g.close();delete process.env.GEMINI_API_KEY;}
});
test('glossary rejects unapproved entries and limits size',()=>{
  assert.throws(()=>instruction({version:'v1',entries:[{ar:'x',de:'y'}]}));
  assert.throws(()=>instruction({version:'v1',approvedBy:'Review',entries:new Array(26).fill({ar:'x',de:'y'})}));
  assert.ok(instruction({version:'v1',approvedBy:'Review',entries:[{ar:'x',de:'y'}]}).includes('x = y'));
});
