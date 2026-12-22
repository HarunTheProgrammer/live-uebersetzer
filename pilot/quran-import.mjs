import {readFileSync} from 'node:fs';
import {QuranStore} from './quran-store.mjs';

const [command,input,file='data/quran.sqlite']=process.argv.slice(2);
if(!['arabic','translations','status'].includes(command)||!input)throw new Error('Aufruf: node pilot/quran-import.mjs arabic|translations <Datei> [Datenbank] oder status <Version> [Datenbank]');
const store=new QuranStore(file);
try{
  if(command==='arabic')console.log(`Arabische Verse importiert: ${store.importArabic(readFileSync(input,'utf8'))}`);
  if(command==='translations')console.log(`Güte-Datensätze importiert: ${store.importTranslations(JSON.parse(readFileSync(input,'utf8')))}`);
  if(command==='status'){const c=store.catalog(input);console.log(JSON.stringify({version:input,verified:c.verified,automaticallyMatchable:c.matchable}));}
}finally{store.close();}
