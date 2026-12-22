// Local quotation lookup wraps only the text stage; ASR workers stay unchanged.
export class QuranClient {
  constructor(client,catalog){this.client=client;this.catalog=catalog;this.translateModel=client.translateModel;this.reviewModel=client.reviewModel;this.managesRequestTimeout=client.managesRequestTimeout;}
  configureTiming(config){this.client.configureTiming?.(config);}
  requestStats(){return this.client.requestStats?.()||[];}
  transcribe(...args){return this.client.transcribe(...args);}
  async translate(source,context,final,signal){
    const segments=this.catalog.split(source),items=[];
    for(const segment of segments){
      signal?.throwIfAborted();
      if(segment.kind==='quote'){items.push({ar:segment.ar,de:segment.de,complete:true,quran:segment.quran});continue;}
      if(segment.kind==='pending'){items.push({ar:segment.ar,de:segment.de,complete:false,quranPending:segment.quranPending});continue;}
      if(!/[\p{L}\p{N}]/u.test(segment.ar)){
        if(items.length)items.at(-1).ar+=segment.ar;
        else items.push({ar:segment.ar,de:'',complete:true});
        continue;
      }
      const result=await this.client.translate(segment.ar,context,final,signal);
      // The model cannot assign a citation or provenance to its own output.
      items.push(...result.items.map(({ar,de,complete})=>({ar,de,complete})));
    }
    return {items,pendingAr:''};
  }
  async review(source,draft,context,signal){
    const items=[],reasons=[];let verdict='pass';
    for(let i=0;i<draft.length;){
      signal?.throwIfAborted();
      if(draft[i].quran||draft[i].quranPending){items.push(structuredClone(draft[i++]));continue;}
      const group=[];while(i<draft.length&&!draft[i].quran&&!draft[i].quranPending)group.push(draft[i++]);
      if(group.every(x=>!x.de)){items.push(...group);continue;}
      const checked=await this.client.review(group.map(x=>x.ar).join(' '),group,context,signal);
      items.push(...checked.items.map(({ar,de,complete})=>({ar,de,complete})));
      if(checked.reason)reasons.push(checked.reason);
      if(checked.verdict==='uncertain')verdict='uncertain';else if(checked.verdict==='rewrite'&&verdict==='pass')verdict='rewrite';
    }
    return {items,verdict,reason:reasons.join(' ').slice(0,600)||(items.some(i=>i.quranPending)?'Erkannte Verse ohne geprüfte Quellenübersetzung bleiben gesperrt.':'Geprüfter Datenbank-Wortlaut; keine KI-Umschreibung.')};
  }
}
