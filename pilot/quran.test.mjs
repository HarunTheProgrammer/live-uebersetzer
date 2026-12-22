import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {QuranStore,QuranCatalog,normalizeArabic,normalizeArabicForMatch,GUETE_SOURCE} from './quran-store.mjs';
import {QuranClient} from './quran-client.mjs';
import {Store} from './store.mjs';
import {ParallelPipeline,parallelConfig} from './parallel-pipeline.mjs';
import {setTimeout as delay} from 'node:timers/promises';

// Synthetic translations exercise the mechanism, never masquerade as Güte text.
const arabic=[{surah:112,ayah:4,ar:'ولم يكن له كفوا أحد'},{surah:2,ayah:255,ar:'الله لا إله إلا هو الحي القيوم لا تأخذه سنة ولا نوم'}];
const verse={surah:112,ayah:4,de:'TEST-QUELLE: unveränderlicher Wortlaut.',status:'verified',verifiedBy:'test',verifiedAt:'2026-12-22T00:00:00Z',retrievedAt:'2026-12-22T00:00:00Z',sourceUrl:GUETE_SOURCE,sourceLocator:'Testfixture',edition:'guete-ev',version:'test'};
const catalog=()=>new QuranCatalog(arabic,[verse],'test');

test('Arabic normalization removes marks but preserves lexical distinctions',()=>{
  assert.equal(normalizeArabic('ٱللَّهُ ۚ لَآ'), 'الله لا');
  assert.notEqual(normalizeArabic('أن'),normalizeArabic('ان'));
  assert.notEqual(normalizeArabic('رحمة'),normalizeArabic('رحمه'));
});
test('full unique verse inside a lecture is isolated, source is untouched',()=>{
  const c=catalog(),source='قال المعلم: وَلَمْ يَكُنْ لَهُ كُفُوًا أَحَدٌ. ثم شرح المعنى';
  const segments=c.split(source);assert.deepEqual(segments.map(x=>x.kind),['speech','quote','speech']);
  assert.equal(segments.map(x=>x.ar).join(''),source);
  assert.equal(segments[1].de,verse.de);assert.equal(segments[1].quran.ayah,4);
});
test('real ASR missing hamza is matched only through an unambiguous alif variant',()=>{
  const c=catalog(),asr='ولم يكن له كفوا احد';
  const item=c.split(asr)[0];assert.equal(item.kind,'quote');assert.equal(item.quran.matchMode,'alif-variant');assert.equal(item.ar,asr);assert.equal(item.de,verse.de);
  assert.equal(c.split(arabic[0].ar)[0].quran.matchMode,'exact');
  assert.notEqual(normalizeArabicForMatch('رحمة'),normalizeArabicForMatch('رحمه'));
});
test('alif-fold collisions are rejected globally, not only among translated verses',()=>{
  const c=new QuranCatalog([...arabic,{surah:113,ayah:1,ar:'ولم يكن له كفوا احد'}],[verse],'test');
  assert.equal(c.split('ولم يكن له كفوا آحد')[0].kind,'speech');
  assert.equal(c.split(arabic[0].ar)[0].quran.matchMode,'exact');
});
test('Güte has priority; Bubenheim fallback retains its own publisher, version and notes',()=>{
  const fallback={...verse,edition:'bubenheim',de:'BUBENHEIM TEST',sourceUrl:'https://quranenc.com/de/browse/german_bubenheim/112#4',sourceVersion:'1.1.6',sourceNotes:'Test footnote'};
  for(const rows of [[fallback,verse],[verse,fallback]])assert.equal(new QuranCatalog(arabic,rows,'test').split(arabic[0].ar)[0].de,verse.de);
  const c=new QuranCatalog(arabic,[fallback,{...verse,status:'draft'}],'test');const quote=c.split(arabic[0].ar)[0];
  assert.equal(quote.de,fallback.de);assert.equal(quote.quran.edition,'bubenheim');assert.equal(quote.quran.sourceVersion,'1.1.6');assert.equal(quote.quran.sourceNotes,'Test footnote');assert.match(quote.quran.sourceLabel,/QuranEnc/);assert.equal(c.coverage.bubenheim,1);
});
test('partial, ASR-error, unreviewed and repeated canonical phrases never become quotes',()=>{
  const c=catalog();
  for(const s of ['ولم يكن له','ولم يكن له كفوا آخر','الله لا إله إلا هو'])assert.ok(c.split(s).every(x=>x.kind==='speech'));
  assert.equal(new QuranCatalog(arabic,[{...verse,status:'draft'}],'test').matchable,0);
  const duplicate=[...arabic,{surah:113,ayah:1,ar:`قال ${arabic[0].ar} ثم قال`}];
  assert.equal(new QuranCatalog(duplicate,[verse],'test').matchable,0);
});
test('consecutive and repeated spoken verses preserve order',()=>{
  const parts=catalog().split(`${arabic[0].ar} ${arabic[0].ar}`);assert.equal(parts.filter(p=>p.kind==='quote').length,2);
});
test('Tanzil unnumbered basmala is not consumed as part of the next verse',()=>{
  const c=new QuranCatalog([{surah:112,ayah:1,ar:'بسم الله الرحمن الرحيم قل هو الله أحد'}],[{...verse,ayah:1}],'test');
  assert.equal(c.split('قل هو الله أحد')[0].kind,'quote');
  const segments=c.split('بسم الله الرحمن الرحيم قل هو الله أحد');
  assert.equal(segments[0].kind,'speech');assert.equal(segments[0].ar.trim(),'بسم الله الرحمن الرحيم');
  assert.equal(segments[1].ar,'قل هو الله أحد');
});
test('verified quote bypasses both model calls; review cannot rewrite it',async()=>{
  const client=new QuranClient({translate(){assert.fail('quote translated by AI');},review(){assert.fail('quote reviewed by AI');}},catalog());
  const result=await client.translate(arabic[0].ar,[],true);
  const checked=await client.review(arabic[0].ar,result.items,{});
  assert.equal(checked.items[0].de,verse.de);assert.equal(checked.items[0].quran.version,'test');
});
test('recognized verse with unavailable German source is held instead of AI-translated',async()=>{
  const c=new QuranCatalog(arabic,[],'test');
  const client=new QuranClient({translate(){assert.fail('missing source was fabricated');},review(){assert.fail('missing source was fabricated');}},c);
  const result=await client.translate(arabic[0].ar,[],true);
  assert.equal(result.items[0].complete,false);assert.equal(result.items[0].quranPending.ayah,4);assert.ok(!result.items[0].quran);
  assert.equal((await client.review(arabic[0].ar,result.items,{})).items[0].complete,false);
});
test('mixed speech is translated/reviewed independently without fabricated citation metadata',async()=>{
  const calls=[];
  const base={translate:async ar=>{calls.push(ar);return {items:[{ar,de:`draft:${ar}`,complete:true,quran:{forged:true}}]};},review:async(ar,items)=>({verdict:'rewrite',reason:'TEST',items:items.map(x=>({...x,de:`revised:${ar}`,quran:{forged:true}}))})};
  const client=new QuranClient(base,catalog()),source=`مقدمة ${arabic[0].ar} خاتمة`;
  const result=await client.translate(source,[],true);assert.equal(calls.length,2);
  const checked=await client.review(source,result.items,{});
  assert.equal(checked.items[1].de,verse.de);assert.ok(checked.items[1].quran);
  assert.ok(!checked.items[0].quran&&!checked.items[2].quran);
  assert.equal(normalizeArabic(checked.items.map(x=>x.ar).join(' ')),normalizeArabic(source));
});
test('import is atomic, rejects missing references and pins immutable versions',()=>{
  const db=new QuranStore(':memory:');
  try{
    db.db.prepare('INSERT INTO quran_arabic VALUES(?,?,?)').run(112,4,arabic[0].ar);
    const bundle={edition:'guete-ev',version:'test',verses:[verse]};
    assert.equal(db.importTranslations(bundle),1);assert.equal(db.importTranslations(bundle),1);
    assert.throws(()=>db.importTranslations({...bundle,verses:[{...verse,de:'Changed'}]}),/unveränderlich/);
    assert.throws(()=>db.importTranslations({...bundle,version:'v2',verses:[verse,{...verse,ayah:5}]}),/Referenz fehlt/);
    assert.equal(db.db.prepare('SELECT count(*) n FROM quran_translation').get().n,1);
    assert.throws(()=>db.importTranslations({...bundle,version:'v2',verses:[{...verse,sourceUrl:'https://example.com/'}]}),/Ungültiger/);
    assert.throws(()=>db.importTranslations({...bundle,version:'v2',verses:[{...verse,verifiedBy:''}]}),/Prüfnachweis/);
    assert.throws(()=>db.catalog('test'),/Vollständiger/);
    assert.throws(()=>db.importArabic('1|1|Test'),/unvollständig/);
  }finally{db.close();}
});
test('reader source survives persistence, held quotes are hidden, human edits remove source claim',()=>{
  const db=new Store(':memory:');
  try{
    const action=(role,type,line,extra={})=>{const s=db.get();return db.action(role,'test',{actionId:randomUUID(),type,sessionId:s.sessionId,sectionId:s.sectionId,...extra},line);};
    const binding=action('director','start');
    db.updateStream(binding.streamId,s=>{s.transport='ready';});
    const journal=db.pipelineJournal(binding.streamId,db.get().sectionId);
    const quote=catalog().split(arabic[0].ar)[0];quote.de=' '+('Long exact source. '.repeat(60))+' ';
    const job=journal.create({kind:'text',sequence:1,status:'ready',items:[quote]});journal.complete(job);
    let line=db.snapshot('reader','gemini').lines[0];assert.equal(db.get().lines.length,1);assert.equal(line.de,quote.de);assert.equal(line.quran.surah,112);
    action('moderator','hold',line.id,{expectedVersion:line.version});line=db.snapshot('reader','gemini').lines[0];assert.equal(line.quran,null);assert.equal(line.de,'Wird geprüft');
    action('moderator','correct',line.id,{expectedVersion:line.version,de:'Edited by moderator.',reason:'Test'});
    line=db.snapshot('reader','gemini').lines[0];assert.equal(line.quran,null);assert.equal(db.get().lines[0].history.at(-1).quran.surah,112);
  }finally{db.close();}
});

test('two ASR windows assemble into a quoted verse and publish it once',async()=>{
  const store=new Store(':memory:');let pipeline,done,error;
  try{
    const state=store.get(),binding=store.action('director','test',{type:'start',actionId:randomUUID(),sessionId:state.sessionId,sectionId:state.sectionId});
    const journal=store.pipelineJournal(binding.streamId,store.get().sectionId);
    const client=new QuranClient({transcribe:async(_,job)=>({text:job.start===0?'ولم يكن':'له كفوا أحد.',words:[]}),translate(){assert.fail('AI translation of known quote');},review(){assert.fail('AI review of known quote');}},catalog());
    pipeline=new ParallelPipeline({journal,client,config:{...parallelConfig({}),reviewMode:'auto'},onReady:()=>{},onError:e=>{error=e;},onDrain:()=>{done=true;}});
    for(let i=0;i<2;i++)pipeline.enqueue({pcm:Buffer.alloc(640),start:i*4,duration:4,commitFrom:i*4,commitUntil:i*4+4});
    pipeline.drain();for(let i=0;i<100&&!done&&!error;i++)await delay(5);
    assert.equal(error,undefined);assert.equal(done,true);assert.equal(store.get().lines.length,1);assert.equal(store.get().lines[0].de,verse.de);assert.equal(store.get().lines[0].quran.ayah,4);
  }finally{pipeline?.close();store.close();}
});
test('retry with a different review client cannot change a persisted quotation',async()=>{
  const store=new Store(':memory:');let pipeline,done,error;
  try{
    const state=store.get(),binding=store.action('director','test',{type:'start',actionId:randomUUID(),sessionId:state.sessionId,sectionId:state.sectionId});
    const journal=store.pipelineJournal(binding.streamId,store.get().sectionId),quote=catalog().split(arabic[0].ar)[0];
    journal.create({kind:'text',sequence:1,textSequence:1,status:'translated',sourceAr:quote.ar,ar:quote.ar,contextAr:[],draftItems:[quote],capturedAt:Date.now()});
    const client={review:async()=>({verdict:'rewrite',reason:'TEST',items:[{ar:quote.ar,de:'Must never replace source',complete:true}]})};
    pipeline=new ParallelPipeline({journal,client,recover:true,config:{...parallelConfig({}),reviewMode:'auto'},onReady:()=>{},onError:e=>{error=e;},onDrain:()=>{done=true;}});
    for(let i=0;i<100&&!done&&!error;i++)await delay(5);
    assert.equal(error,undefined);assert.equal(done,true);assert.equal(store.get().lines[0].de,verse.de);assert.equal(store.get().lines[0].quran.ayah,4);
  }finally{pipeline?.close();store.close();}
});
