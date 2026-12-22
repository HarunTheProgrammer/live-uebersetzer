import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {loadEnvFile} from 'node:process';
import {QuranStore,normalizeArabicForMatch} from './quran-store.mjs';
import {QuranClient} from './quran-client.mjs';
import {ContextClient} from './context-client.mjs';
import {prepareRecitation,runRecitation} from './test-recitation.mjs';

const mode=process.argv[2]||'--prepare';
if(!['--prepare','--text','--live'].includes(mode))throw new Error('Aufruf: node pilot/recitation-suite.mjs --prepare|--text|--live');
const version='2026-12-22-full-1';
const cases=[[112,4],[112,3],[112,1],[113,1],[113,3],[113,4],[113,5],[114,1],[20,25],[20,27]].map(([surah,ayah])=>({surah,ayah,reference:`${surah}:${ayah}`}));
const folder='data/recitation-tests';mkdirSync(folder,{recursive:true});
const db=new QuranStore('data/quran.sqlite',{readOnly:true});let catalog;
try{
  catalog=db.catalog(version);
  for(const item of cases){
    const e=catalog.entries.find(e=>e.surah===item.surah&&e.ayah===item.ayah&&e.de);
    if(!e)throw new Error(`Testvers nicht eindeutig verfügbar: ${item.reference}`);
    const original=db.db.prepare('SELECT ar FROM quran_arabic WHERE surah=? AND ayah=?').get(item.surah,item.ayah).ar;
    const bare=item.ayah===1&&item.surah!==1&&item.surah!==9?original.replace(/^بسم الله الرحمن الرحيم /u,''):original;
    item.expected={surah:item.surah,ayah:item.ayah,ar:bare,de:e.de,...(bare!==original?{withBasmala:original}:{})};item.edition=e.edition;
  }
}finally{db.close();}

if(mode==='--text'){
  const results=cases.map(item=>{
    const check=source=>{const parts=catalog.split(source);return parts.length===1&&parts[0].quran?.surah===item.surah&&parts[0].quran?.ayah===item.ayah&&parts[0].de===item.expected.de;};
    return {reference:item.reference,edition:item.edition,exact:check(item.expected.ar),alifVariant:check(normalizeArabicForMatch(item.expected.ar)),missingWordRejected:!check(item.expected.ar.split(' ').slice(0,-1).join(' '))};
  });
  const saved='data/recitation-tests/result-1797973053977.json';
  const previous=existsSync(saved)?catalog.split(JSON.parse(readFileSync(saved,'utf8')).transcript).map(p=>({kind:p.kind,reference:p.quran?`${p.quran.surah}:${p.quran.ayah}`:null,matchMode:p.quran?.matchMode})):null;
  const report={mode:'text-only',geminiCalled:false,version,passed:results.every(r=>r.exact&&r.alifVariant&&r.missingWordRejected),results,savedAsrRecheck:previous};
  writeFileSync(`${folder}/suite-text.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}else{
  const prepared=[];
  // Bounded download concurrency, independent of production ASR concurrency.
  for(let i=0;i<cases.length;i+=3){
    const group=await Promise.all(cases.slice(i,i+3).map(async item=>({...item,...await prepareRecitation(folder,item)})));prepared.push(...group);
    for(const item of group)console.log(`${item.reference} vorbereitet: ${item.report.audio.seconds.toFixed(2)} s · ${item.edition}`);
  }
  if(mode==='--prepare'){
    writeFileSync(`${folder}/suite-prepared.json`,JSON.stringify({mode:'prepare-only',geminiCalled:false,version,cases:prepared.map(({reference,edition,report})=>({reference,edition,...report}))},null,2));
    console.log('10 Aufnahmen vorbereitet. Echtlauf: node pilot/recitation-suite.mjs --live');
  }else{
    try{loadEnvFile('.env.pilot.local');}catch{}
    const base=new ContextClient({transcribeModel:'gemini-transcribe-1',translateModel:'gemini-helium',reviewModel:'gemini-helium'});
    const controller=new AbortController(),interrupt=()=>controller.abort();process.once('SIGINT',interrupt);
    const results=[],file=`${folder}/suite-live-${Date.now()}.json`;
    const save=()=>writeFileSync(file,JSON.stringify({mode:'live',version,complete:results.length===cases.length,completed:results.length,total:cases.length,passed:results.filter(r=>r.passed).length,results},null,2));
    save();console.log(`Ergebnisse: ${file}`);
    try{
      // Separate test sessions, two at a time; each retains the real production
      // windowing, request limits, scheduling, and 100-ms real-time PCM input.
      for(let i=0;i<prepared.length&&!controller.signal.aborted;i+=2){
        await Promise.all(prepared.slice(i,i+2).map(async item=>{
          const calls={transcribe:0,translate:0,review:0},instrumented={translateModel:base.translateModel,reviewModel:base.reviewModel};
          for(const method of Object.keys(calls))instrumented[method]=(...args)=>{calls[method]++;return base[method](...args);};
          console.log(`START ${item.reference}`);
          const result=await runRecitation(item.pcm,{client:new QuranClient(instrumented,catalog),expected:item.expected,signal:controller.signal});
          results.push({reference:item.reference,edition:item.edition,source:item.report.source,audio:item.report.audio,calls,...result});save();
          console.log(`${result.passed?'PASS':'FAIL'} ${item.reference} · ${(result.elapsedMs/1000).toFixed(2)} s · ${result.error||'Ergebnis gespeichert'}`);
        }));
      }
    }finally{process.removeListener('SIGINT',interrupt);save();}
    console.log(`${results.filter(r=>r.passed).length}/${cases.length} bestanden. Bericht: ${file}`);
    if(results.length!==cases.length||results.some(r=>!r.passed))process.exitCode=1;
  }
}
