// Bounded fallback for this Arabic/German pilot, not a universal language model.
// Original spelling and token order remain untouched. Evidence is persisted.
const german=new Set('der die das den dem des ein eine einer einen einem eines und oder aber auch dass ist sind war waren wird werden wurde wurden wir uns unser unsere ihr ihre ihren ich mich du dich er sie es man mit von vom zum zur zu im in auf an am aus bei nach vor über unter für ohne durch gegen als wie wenn weil denn doch nur noch schon nicht kein keine auch so hier dort heute jetzt dann diese dieser dieses diesen diesem sich hat haben hatte kann können muss soll sagte sagt sagte sagte diese seien einem alle alles immer wieder bitte vielen danke guten morgen ja nein worte wort herz herzen gläubigen erinnerung erinnert sehen gesehen wissen tun ihm ihn ihn möge'.split(' '));
const ar=/\p{Script=Arabic}/u,latin=/\p{Script=Latin}/u;
for(const word of ['durfte','durften','dürfen','dürfte','während','außerdem','ebenfalls','beziehungsweise'])german.add(word);
const distinctiveGerman=new Set(['während','außerdem','beziehungsweise']);
const sharedWords=new Set(['in','an','am','so','die','war','hat','man','also']);
const words=text=>text.toLocaleLowerCase('de').match(/\p{L}+/gu)||[];
const code=value=>String(value||'und').toLowerCase().split('-')[0];

export function resolveLanguages(segments,{previousLanguage=null}={}){
  const resolved=[];let previous=previousLanguage;
  for(const segment of segments){
    const declared=code(segment.languageCode);
    if(['ar','de'].includes(segment.language)){
      resolved.push({...segment,languageEvidence:segment.languageEvidence||(declared==='und'?'provided-language':'api')});previous=segment.language;continue;
    }
    // Explicit unsupported or contradictory provider labels are not overridden.
    if(!['und',''].includes(declared)) {resolved.push({...segment,language:'und',languageEvidence:'provider-conflict'});continue;}
    const chunks=[];
    for(const token of segment.text.trim().split(/\s+/u).filter(Boolean)){
      const script=ar.test(token)?'ar':latin.test(token)?'latin':chunks.at(-1)?.script||'neutral';
      if(chunks.at(-1)?.script===script)chunks.at(-1).text+=' '+token;else chunks.push({script,text:token});
    }
    let tokenIndex=0;
    for(const chunk of chunks){
      const lexemes=words(chunk.text),hits=new Set(lexemes.filter(w=>german.has(w)));
      const specific=[...hits].filter(w=>!sharedWords.has(w));
      const language=chunk.script==='ar'?'ar':chunk.script==='latin'&&((specific.length>0&&(hits.size>=2||previous==='de'))||lexemes.some(w=>distinctiveGerman.has(w)))?'de':'und';
      const count=chunk.text.split(' ').length,timed=segment.timedWords?.slice(tokenIndex,tokenIndex+count);tokenIndex+=count;
      resolved.push({...segment,text:chunk.text,language,languageEvidence:language==='ar'?'arabic-script':language==='de'?'german-lexicon':'insufficient-evidence',start:timed?.[0]?.start??segment.start,end:timed?.at(-1)?.end??segment.end,timedWords:timed,timingApproximate:chunks.length>1&&!timed});
      if(language!=='und')previous=language;
    }
  }
  return resolved;
}
