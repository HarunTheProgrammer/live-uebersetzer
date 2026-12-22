import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';

export const GUETE_SOURCE='https://gueteverein.de/neue-deutsche-quranuebersetzung/';
export const TANZIL_SOURCE='https://tanzil.net';
export const EDITIONS={
  'guete-ev':{label:'Güte e. V.',host:'gueteverein.de',priority:0},
  bubenheim:{label:'Bubenheim / Elias · QuranEnc',host:'quranenc.com',priority:1}
};
// Only the search index is normalized. Source texts are never rewritten.
export function normalizeArabic(text){
  return text.replace(/\u0653/gu,'').normalize('NFC').replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/gu,'').replace(/ٱ/gu,'ا').replace(/[^\p{L}\p{N}\s]/gu,' ').trim().replace(/\s+/gu,' ');
}
// Secondary search only: ASR often omits hamza on alif. Never fold ta marbuta,
// ya, or hamza on waw/ya, and never modify the displayed/stored Arabic text.
export const normalizeArabicForMatch=text=>normalizeArabic(text).replace(/[أإآ]/gu,'ا');
const tokens=text=>[...text.matchAll(/[\p{L}\p{M}\p{N}\u0640]+/gu)].map(m=>({value:normalizeArabic(m[0]),start:m.index,end:m.index+m[0].length})).filter(t=>t.value);
const text=(v,max=30000)=>typeof v==='string'&&v.trim()&&v.length<=max;
const reference=r=>Number.isInteger(r.surah)&&r.surah>=1&&r.surah<=114&&Number.isInteger(r.ayah)&&r.ayah>=1&&r.ayah<=286;
function officialUrl(value,edition){try{const u=new URL(value);return u.protocol==='https:'&&u.hostname===EDITIONS[edition]?.host&&!u.username&&!u.password;}catch{return false;}}

export class QuranStore {
  constructor(file,{readOnly=false}={}){
    if(file!==':memory:'&&!readOnly)mkdirSync(dirname(file),{recursive:true});
    this.db=new DatabaseSync(file,{readOnly});
    if(!readOnly)this.db.exec(`
      CREATE TABLE IF NOT EXISTS quran_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS quran_arabic(surah INTEGER, ayah INTEGER, ar TEXT NOT NULL, PRIMARY KEY(surah,ayah));
      CREATE TABLE IF NOT EXISTS quran_translation(surah INTEGER, ayah INTEGER, edition TEXT, version TEXT, body TEXT NOT NULL,
        PRIMARY KEY(surah,ayah,edition,version));
      CREATE TABLE IF NOT EXISTS quran_release(version TEXT PRIMARY KEY, body TEXT NOT NULL);
    `);
  }
  transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  importArabic(raw){
    const rows=raw.split(/\r?\n/u).filter(l=>/^\d+\|\d+\|/u.test(l)).map(l=>{const [s,a,...parts]=l.split('|');return {surah:Number(s),ayah:Number(a),ar:parts.join('|')};});
    const keys=new Set(rows.map(r=>`${r.surah}:${r.ayah}`));
    if(rows.length!==6236||keys.size!==6236||new Set(rows.map(r=>r.surah)).size!==114||rows.some(r=>!reference(r)||!text(r.ar)))throw new Error('Arabischer Korpus unvollständig oder ungültig (erwartet: 6236 Verse / 114 Suren).');
    for(let s=1;s<=114;s++){const ayahs=rows.filter(r=>r.surah===s).map(r=>r.ayah).sort((a,b)=>a-b);if(ayahs.some((a,i)=>a!==i+1))throw new Error('Lücke in der Versnummerierung.');}
    if(!raw.includes('Tanzil')||!raw.includes('TERMS OF USE'))throw new Error('Tanzil-Quellen- und Lizenzhinweis fehlt.');
    this.transaction(()=>{
      if(this.db.prepare('SELECT count(*) n FROM quran_translation').get().n)throw new Error('Arabischen Korpus nach Übersetzungsimport nicht austauschen; neue Datenbank erstellen.');
      this.db.exec('DELETE FROM quran_arabic');const put=this.db.prepare('INSERT INTO quran_arabic VALUES(?,?,?)');for(const r of rows)put.run(r.surah,r.ayah,r.ar);
      this.db.prepare('INSERT OR REPLACE INTO quran_meta VALUES(?,?)').run('arabicSource',raw.split(/\r?\n/u).filter(l=>!/^\d+\|\d+\|/u.test(l)).join('\n'));
    });return rows.length;
  }
  importTranslations(bundle){
    if(!Object.hasOwn(EDITIONS,bundle?.edition||'')||!text(bundle.version,120)||!Array.isArray(bundle.verses)||!bundle.verses.length)throw new Error('Import benötigt eine erlaubte edition, version und verses.');
    const seen=new Set();
    return this.transaction(()=>{
      const put=this.db.prepare('INSERT INTO quran_translation VALUES(?,?,?,?,?)');
      for(const row of bundle.verses){
        const key=`${row.surah}:${row.ayah}`;
        if(!reference(row)||seen.has(key)||!text(row.de)||!officialUrl(row.sourceUrl,bundle.edition)||!text(row.sourceLocator,300)||!text(row.retrievedAt,50)||!Number.isFinite(Date.parse(row.retrievedAt)))throw new Error(`Ungültiger oder doppelter Datensatz: ${key}`);
        if(bundle.edition==='bubenheim'&&!text(row.sourceVersion,120))throw new Error(`QuranEnc-Ausgabenversion fehlt: ${key}`);
        if(row.sourceNotes!==undefined&&(typeof row.sourceNotes!=='string'||row.sourceNotes.length>60000))throw new Error(`Ungültige Quellenhinweise: ${key}`);
        if(!['draft','verified'].includes(row.status))throw new Error(`Prüfstatus fehlt: ${key}`);
        if(row.status==='verified'&&(!text(row.verifiedBy,120)||!Number.isFinite(Date.parse(row.verifiedAt))))throw new Error(`Prüfnachweis fehlt: ${key}`);
        if(!this.db.prepare('SELECT 1 FROM quran_arabic WHERE surah=? AND ayah=?').get(row.surah,row.ayah))throw new Error(`Arabische Referenz fehlt: ${key}`);
        const existing=this.db.prepare('SELECT body FROM quran_translation WHERE surah=? AND ayah=? AND edition=? AND version=?').get(row.surah,row.ayah,bundle.edition,bundle.version);
        const body=JSON.stringify({...row,edition:bundle.edition,version:bundle.version});
        if(existing&&existing.body!==body)throw new Error(`Version unveränderlich: ${key}. Für Änderungen neue version vergeben.`);
        if(!existing)put.run(row.surah,row.ayah,bundle.edition,bundle.version,body);seen.add(key);
      }return seen.size;
    });
  }
  catalog(version){
    const arabic=this.db.prepare('SELECT * FROM quran_arabic ORDER BY surah,ayah').all();
    if(arabic.length!==6236)throw new Error('Vollständiger arabischer Vergleichskorpus fehlt.');
    const translated=this.db.prepare('SELECT body FROM quran_translation WHERE version=?').all(version).map(r=>JSON.parse(r.body));
    if(!translated.length)throw new Error(`Datenversion nicht vorhanden: ${version}`);
    return new QuranCatalog(arabic,translated,version);
  }
  release(version,metadata){
    const c=this.catalog(version);if(c.selected.size!==6236)throw new Error('Freigabe erfordert 6236 übersetzte Verse.');
    const body=JSON.stringify({...metadata,version,coverage:c.coverage});
    const old=this.db.prepare('SELECT body FROM quran_release WHERE version=?').get(version);
    if(old&&old.body!==body)throw new Error('Datenfreigabe bereits vorhanden und unveränderlich.');
    if(!old)this.db.prepare('INSERT INTO quran_release VALUES(?,?)').run(version,body);
    return JSON.parse(body);
  }
  close(){this.db.close();}
}

// A verse must be complete, >=4 words and unique even as a substring across
// the ENTIRE Arabic corpus. No fuzzy matches or language-model verse IDs.
export class QuranCatalog {
  constructor(arabic,translations,version){
    this.version=version;
    const corpus=arabic.map(r=>{
      const original=normalizeArabic(r.ar);
      // Tanzil prepends the unnumbered basmala to first verses except 1 and 9.
      // Exclude that prefix from the matched verse span, never from stored text.
      const verse=r.ayah===1&&r.surah!==1&&r.surah!==9?original.replace(/^بسم الله الرحمن الرحيم /u,''):original;
      return {...r,words:verse.split(' '),search:` ${original} `};
    });
    const byWord=new Map(),byFoldedWord=new Map();
    for(const r of corpus){
      r.foldedSearch=` ${normalizeArabicForMatch(r.search)} `;
      for(const [index,value] of [[byWord,r.search],[byFoldedWord,r.foldedSearch]])for(const w of new Set(value.trim().split(' '))){if(!index.has(w))index.set(w,[]);index.get(w).push(r);}
    }
    const translated=new Map();
    for(const t of translations.filter(t=>t.status==='verified').sort((a,b)=>(EDITIONS[a.edition]?.priority??99)-(EDITIONS[b.edition]?.priority??99))){
      const key=`${t.surah}:${t.ayah}`;if(!translated.has(key))translated.set(key,t);
    }
    this.selected=translated;this.coverage={arabic:arabic.length,translated:translated.size,guete:[...translated.values()].filter(t=>t.edition==='guete-ev').length,bubenheim:[...translated.values()].filter(t=>t.edition==='bubenheim').length};
    this.entries=[];this.verified=translated.size;this.strictIndex=new Map();this.foldedIndex=new Map();
    for(const original of corpus){
      const words=original.words;if(words.length<4)continue;const needle=` ${words.join(' ')} `;
      const references=byWord.get(words[0]).filter(r=>r.search.includes(needle));
      const folded=words.map(normalizeArabicForMatch),foldedNeedle=` ${folded.join(' ')} `;
      const foldedReferences=byFoldedWord.get(folded[0]).filter(r=>r.foldedSearch.includes(foldedNeedle));
      if(references.length===1){
        const entry={surah:original.surah,ayah:original.ayah,...translated.get(`${original.surah}:${original.ayah}`),words,foldedWords:foldedReferences.length===1?folded:null};this.entries.push(entry);
        if(!this.strictIndex.has(words[0]))this.strictIndex.set(words[0],[]);this.strictIndex.get(words[0]).push(entry);
        if(entry.foldedWords){if(!this.foldedIndex.has(folded[0]))this.foldedIndex.set(folded[0],[]);this.foldedIndex.get(folded[0]).push(entry);}
      }
    }
    this.matchable=this.entries.filter(e=>e.de).length;
  }
  split(source){
    const sourceTokens=tokens(source),found=new Map();
    for(const mode of ['exact','alif-variant']){
      const relaxed=mode==='alif-variant',index=relaxed?this.foldedIndex:this.strictIndex;
      for(let i=0;i<sourceTokens.length;i++){
        const first=relaxed?normalizeArabicForMatch(sourceTokens[i].value):sourceTokens[i].value;
        for(const entry of index.get(first)||[]){
          const words=relaxed?entry.foldedWords:entry.words;
          if(words.every((w,j)=>sourceTokens[i+j]&&(relaxed?normalizeArabicForMatch(sourceTokens[i+j].value):sourceTokens[i+j].value)===w)){
            const start=sourceTokens[i].start,end=sourceTokens[i+words.length-1].end,key=`${start}:${end}:${entry.surah}:${entry.ayah}`;
            if(!found.has(key))found.set(key,{entry,start,end,mode});
          }
        }
      }
    }
    const matches=[...found.values()];
    // Overlapping matches are ambiguous; never select one by a guessed score.
    const unique=matches.filter(m=>!matches.some(n=>n!==m&&m.start<n.end&&n.start<m.end)).sort((a,b)=>a.start-b.start);
    const segments=[];let end=0;
    for(const m of unique){
      if(source.slice(end,m.start).trim())segments.push({ar:source.slice(end,m.start),kind:'speech'});
      const e=m.entry;
      if(e.de)segments.push({kind:'quote',ar:source.slice(m.start,m.end),de:e.de,complete:true,quran:{surah:e.surah,ayah:e.ayah,edition:e.edition,version:e.version,sourceVersion:e.sourceVersion||e.version,sourceLabel:EDITIONS[e.edition]?.label||e.edition,sourceUrl:e.sourceUrl,sourceLocator:e.sourceLocator,sourceNotes:e.sourceNotes||'',matchMode:m.mode,arabicSource:TANZIL_SOURCE}});
      else segments.push({kind:'pending',ar:source.slice(m.start,m.end),de:`Qurʾān ${e.surah}:${e.ayah} erkannt. Geprüfte Übersetzung fehlt im lokalen Bestand.`,complete:false,quranPending:{surah:e.surah,ayah:e.ayah}});
      end=m.end;
    }
    if(source.slice(end).trim())segments.push({ar:source.slice(end),kind:'speech'});
    return segments.length?segments:[{ar:source,kind:'speech'}];
  }
  safeCut(source,proposed,{holdPartial=true}={}){
    let offset=0;
    for(const segment of this.split(source)){
      const start=source.indexOf(segment.ar,offset),end=start+segment.ar.length;
      if(segment.kind!=='speech'&&start<proposed&&proposed<end)return end;
      offset=end;
    }
    if(!holdPartial)return proposed;
    const ts=tokens(source);
    for(let i=0;i<ts.length;i++){
      const suffix=ts.slice(i).map(t=>normalizeArabicForMatch(t.value));
      for(const entry of this.foldedIndex.get(suffix[0])||[]){
        if(suffix.length<entry.foldedWords.length&&suffix.every((word,j)=>word===entry.foldedWords[j]))return Math.min(proposed,ts[i].start);
      }
    }
    return proposed;
  }
}
