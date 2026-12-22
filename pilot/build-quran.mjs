import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {QuranStore,GUETE_SOURCE} from './quran-store.mjs';

const version=process.argv[2]||'2026-12-22-full-1';
if(!/^\d{4}-\d{2}-\d{2}-full-\d+$/u.test(version))throw new Error('Datenversion: YYYY-MM-DD-full-N');
const date=version.slice(0,10),folder=`data/quran/releases/${version}`;
mkdirSync(folder,{recursive:true});
async function snapshot(name,url,seed){
  const file=`${folder}/${name}`;
  if(!existsSync(file)){
    let bytes;
    if(seed&&existsSync(seed))bytes=readFileSync(seed);
    else {const response=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw new Error(`${name}: HTTP ${response.status}`);bytes=Buffer.from(await response.arrayBuffer());}
    writeFileSync(file,bytes,{flag:'wx'});
  }
  return {file,url,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')};
}
// Reuse the already downloaded sources only for this initial release.
const seed=(name)=>version==='2026-12-22-full-1'?`data/quran/sources/${name}`:undefined;
const [guete,metadata,list,arabic]=await Promise.all([
  snapshot('guete.html',GUETE_SOURCE,seed('guete-2026-12-22.html')),
  snapshot('quran-data.xml','https://tanzil.net/res/text/metadata/quran-data.xml',seed('quran-data.xml')),
  snapshot('quranenc-list.json','https://quranenc.com/api/v1/translations/list/de?localization=de',seed('quranenc-de-list.json')),
  snapshot('tanzil.txt','https://tanzil.net/pub/download/index.php?quranType=simple-clean&outType=txt-2&agree=true',version==='2026-12-22-full-1'?'data/quran/tanzil-simple-clean.txt':undefined)
]);
const info=JSON.parse(readFileSync(list.file,'utf8')).translations.find(t=>t.key==='german_bubenheim');
if(!info||!/^\d+\.\d+\.\d+$/u.test(info.version)||new URL(info.database_uncompressed_url).origin!=='https://quranenc.com')throw new Error('Bubenheim-Metadaten ungültig.');
const bubenheim=await snapshot('bubenheim.sqlite',info.database_uncompressed_url,seed(`bubenheim-${info.version}.sqlite`));
const gueteBundleFile=`${folder}/guete.json`;
if(!existsSync(gueteBundleFile)){
  const extraction=spawnSync('python',['-X','utf8','pilot/guete_corpus.py',guete.file,metadata.file,gueteBundleFile,'--version',version,'--retrieved-at',date],{windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:1000000});
  if(extraction.error||extraction.status!==0)throw new Error(`Güte-Import fehlgeschlagen: ${extraction.stderr||extraction.error?.message}`);
}
const gueteBundle=JSON.parse(readFileSync(gueteBundleFile,'utf8'));
const rejected=new Set(gueteBundle.importReport.rejectedPages.flatMap(p=>p.expected.map(([s,a])=>`${s}:${a}`)));
const upstream=new DatabaseSync(bubenheim.file,{readOnly:true});let rows;
try{rows=upstream.prepare('SELECT sura,aya,translation,footnotes FROM translations ORDER BY sura,aya').all();}finally{upstream.close();}
if(rows.length!==6236)throw new Error('Bubenheim enthält nicht 6236 Verse.');
const bundle={edition:'bubenheim',version,verses:rows.map(r=>({surah:r.sura,ayah:r.aya,de:r.translation,status:'verified',
  sourceUrl:`https://quranenc.com/de/browse/german_bubenheim/${r.sura}#${r.aya}`,sourceLocator:`QuranEnc german_bubenheim, ${r.sura}:${r.aya}`,
  sourceVersion:info.version,sourceNotes:r.footnotes||'',retrievedAt:date,verifiedAt:date,
  verifiedBy:'Unveränderte Übernahme der offiziellen QuranEnc-SQLite-Zeile mit expliziter Sure und Versnummer',verification:'upstream-numbered-database',
  fallbackReason:rejected.has(`${r.sura}:${r.aya}`)?'guete-page-quarantined':'guete-not-in-verified-snapshot'}))};
const store=new QuranStore('data/quran.sqlite');
try{
  if(!store.db.prepare('SELECT count(*) n FROM quran_arabic').get().n)store.importArabic(readFileSync(arabic.file,'utf8'));
  // Each source import is atomic; the release marker is written only after
  // all 6236 references have a verified selected translation.
  store.importTranslations(bundle);store.importTranslations(gueteBundle);
  const result=store.release(version,{createdAt:date,sources:{arabic:{...arabic,publisher:'Tanzil',licenseUrl:'https://tanzil.net/docs/Text_License'},metadata,guete:{...guete,publisher:'Förderverein Güte e. V.',distribution:'local-source-snapshot; no blanket redistribution license asserted'},bubenheim:{...bubenheim,publisher:'QuranEnc.com',translators:info.description,sourceVersion:info.version,termsUrl:'https://quranenc.com/de/home/about/usage'}},gueteImport:gueteBundle.importReport});
  writeFileSync(`${folder}/coverage.json`,JSON.stringify(result,null,2));
  console.log(JSON.stringify({version,coverage:result.coverage,guetePagesAccepted:result.gueteImport.pagesAccepted,quarantinedPages:result.gueteImport.rejectedPages.map(p=>p.page),report:`${folder}/coverage.json`},null,2));
}finally{store.close();}
