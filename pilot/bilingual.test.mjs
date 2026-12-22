import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {selectTranscript} from './transcribe.mjs';
import {ContextClient} from './context-client.mjs';
import {ParallelPipeline,parallelConfig,planText} from './parallel-pipeline.mjs';
import {QuranClient} from './quran-client.mjs';
import {QuranCatalog,GUETE_SOURCE} from './quran-store.mjs';
import {Store} from './store.mjs';

const response=parts=>({candidates:[{finishReason:'STOP',content:{parts}}]});
const part=(text,languageCode,start=0)=>({text,audioTranscription:{languageCode,words:text.split(' ').map((word,i)=>({word,startOffset:`${start+i/10}s`,endOffset:`${start+(i+1)/10}s`}))}});
const window={start:0,duration:4,commitFrom:0,commitUntil:4};
const segment=(text,language,start,end)=>({text,language,languageCode:language,start,end});
const asr=segments=>({text:segments.map(s=>s.text).join(' '),raw:'',words:[],segments});
async function until(fn){for(let i=0;i<500;i++){if(fn())return;await delay(3);}assert.fail('Pipeline did not settle');}

test('ASR retains code switches and regional language metadata after overlap ownership',()=>{
  const result=selectTranscript(response([part('Guten Morgen.', 'de-DE'),part('لا إله إلا الله', 'ar-SA',1),part('Das ist die Erklärung.', 'de-DE',2),{thought:true,...part('ignore','en',3)}]),{...window,commitFrom:.1},{multilingual:true});
  assert.equal(result.text,'Morgen. لا إله إلا الله Das ist die Erklärung.');
  assert.deepEqual(result.segments.map(s=>s.language),['de','ar','de']);
  assert.equal(result.segments[0].start,.1);
  assert.equal(result.segments[1].languageCode,'ar-SA');
  assert.equal(result.segments.at(-1).end,2.4);
});

test('missing, unsupported or contradictory language codes are not guessed as German',()=>{
  for(const [text,code] of [['This is English.',undefined],['Merhaba dünya','tr-TR'],['لا إله إلا الله','de-DE'],['Das ist Deutsch.','ar-SA']]){
    const result=selectTranscript(response([part(text,code)]),window,{multilingual:true});
    assert.equal(result.text,text);assert.equal(result.segments[0].language,'und');
  }
  const name=selectTranscript(response([part('قال Harun ذلك','ar')]),window,{multilingual:true});
  assert.equal(name.segments[0].language,'ar');
});

test('parallel ASR requests both languages verbatim with word timings and no transliteration prompt',async()=>{
  let sent;
  const client=new ContextClient({key:'test-only',fetchImpl:async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>response([part('Guten Morgen.','de-DE')])};}});
  const result=await client.transcribe(Buffer.alloc(128000),window,new AbortController().signal);
  assert.deepEqual(sent.generationConfig.audioTranscriptionConfig,{languageCodes:['ar','de'],mode:'VERBATIM',wordTimestamp:true});
  assert.equal(sent.contents[0].parts.length,1);assert.equal(sent.contents[0].parts[0].inlineData.mimeType,'audio/wav');
  assert.equal(result.segments[0].language,'de');
});

test('language changes flush unfinished carry without mixing source or dropping the last phrase',()=>{
  const first=planText(null,{...window,ar:'قال المعلم',segments:[segment('قال المعلم','ar',0,1)]});
  const next=planText(JSON.parse(JSON.stringify(first.state)),{start:4,duration:4,commitUntil:8,ar:'Guten Morgen شرح الدرس',segments:[segment('Guten Morgen','de',4,5),segment('شرح الدرس','ar',6,7)]},true);
  assert.deepEqual(next.works.map(w=>[w.sourceLanguage,w.sourceText]),[['ar','قال المعلم'],['de','Guten Morgen'],['ar','شرح الدرس']]);
  assert.deepEqual(next.works.map(w=>w.textSequence),[1,2,3]);assert.equal(next.state.buffer,'');
  assert.ok(next.works.every(w=>!w.contextAr.some(c=>c.includes('Guten'))));
  assert.throws(()=>planText(null,{...window,ar:'Missing words',segments:[]}),/decken/);
});

function harness(client){
  const store=new Store(':memory:');let done,error;
  const action=type=>{const s=store.get();return store.action('director','test',{type,actionId:randomUUID(),sessionId:s.sessionId,sectionId:s.sectionId});};
  const binding=action('start'),journal=store.pipelineJournal(binding.streamId,store.get().sectionId);
  const p=new ParallelPipeline({client,journal,config:{...parallelConfig({}),reviewMode:'auto',requestTimeoutMs:1000,reviewTimeoutMs:500},onReady:()=>store.updateStream(binding.streamId,s=>{s.transport='ready';}),onError:e=>{error=e;},onDrain:r=>{done=r;}});
  const add=()=>p.enqueue({...window,pcm:Buffer.alloc(128000)});
  return {store,p,journal,add,action,get done(){return done;},get error(){return error;}};
}

test('German bypasses all text AI, while ordered publication waits for earlier Arabic',async()=>{
  let finish,translationCalls=0,reviewCalls=0;
  const h=harness({transcribe:async()=>asr([segment('هذا درس.','ar',0,1),segment('Das ist eine Erklärung.','de',1,2),segment('Merhaba.','und',2,3)]),
    translate:source=>{translationCalls++;return new Promise(resolve=>{finish=()=>resolve({items:[{ar:source,de:'Das ist ein Unterricht.',complete:true}]});});},
    review:async(_source,draft)=>{reviewCalls++;return {items:draft,verdict:'pass',reason:'OK'};}});
  try{
    h.add();h.p.drain();await until(()=>finish&&h.p.textJobs().filter(j=>j.status==='ready').length===2);
    assert.equal(h.store.get().lines.length,0);finish();await until(()=>h.done||h.error);assert.equal(h.error,undefined);
    assert.equal(translationCalls,1);assert.equal(reviewCalls,1);
    const lines=h.store.get().lines;assert.deepEqual(lines.map(l=>l.sourceLanguage),['ar','de','und']);
    assert.equal(lines[1].de,'Das ist eine Erklärung.');assert.equal(lines[1].sourceText,lines[1].de);assert.equal(lines[1].review.verdict,'original');assert.equal(lines[2].status,'held');
    const reader=h.store.snapshot('reader','gemini');assert.equal(reader.lines[2].de,'Wird geprüft');
    assert.ok(!JSON.stringify(reader).includes('Merhaba'));assert.ok(!JSON.stringify(reader).includes('هذا درس'));
    assert.equal(h.store.snapshot('moderator','gemini').arabic[0].segments.length,3);
  }finally{h.p.close();h.store.close();}
});

test('German carry survives recovery, retains names and repetitions, and never invokes review',async()=>{
  let h;const client={transcribe:async()=>asr([segment('Harun sagt ja ja','de',0,1)]),translate:()=>assert.fail('German translated'),review:()=>assert.fail('German reviewed')};
  h=harness(client);
  try{
    h.add();await until(()=>h.journal.assembly().buffer==='Harun sagt ja ja');h.p.close();
    let done;
    const recovered=new ParallelPipeline({client,journal:h.journal,recover:true,config:{...parallelConfig({}),reviewMode:'auto'},onReady:()=>{},onError:e=>assert.fail(e),onDrain:r=>{done=r;}});
    try{await until(()=>done);assert.equal(h.store.get().lines[0].de,'Harun sagt ja ja');assert.equal(h.store.get().lines[0].sourceLanguage,'de');assert.equal(h.store.get().arabic.length,1);}
    finally{recovered.close();}
  }finally{h.p.close();h.store.close();}
});

test('German speech beside a Quran verse preserves the exact sourced quotation with no text AI',async()=>{
  const ar='ولم يكن له كفوا أحد',de='TEST-QUELLE: unveränderlicher Wortlaut.';
  const catalog=new QuranCatalog([{surah:112,ayah:4,ar}],[{surah:112,ayah:4,de,status:'verified',edition:'guete-ev',version:'test',sourceUrl:GUETE_SOURCE,sourceLocator:'Testfixture'}],'test');
  const client=new QuranClient({transcribe:async()=>asr([segment('Der Vers lautet','de',0,.5),segment(ar,'ar',.5,2),segment('Das war ein Zitat.','de',2,3)]),translate:()=>assert.fail('Quote translated'),review:()=>assert.fail('Quote rewritten')},catalog);
  const h=harness(client);
  try{h.add();h.p.drain();await until(()=>h.done||h.error);assert.equal(h.error,undefined);
    const lines=h.store.get().lines;assert.deepEqual(lines.map(l=>l.de),['Der Vers lautet',de,'Das war ein Zitat.']);
    assert.equal(lines[1].quran.ayah,4);assert.deepEqual(lines.map(l=>l.outputKind),['original','quotation','original']);
  }finally{h.p.close();h.store.close();}
});
