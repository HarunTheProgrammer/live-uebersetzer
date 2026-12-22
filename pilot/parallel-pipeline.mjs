import {AudioWindows} from './transcribe.mjs';
import {ContextClient,reviewMode} from './context-client.mjs';
import {resolveLanguages} from './languages.mjs';

const clean=text=>text.trim().split(/\s+/u).filter(Boolean).join(' ');
const integer=(value,fallback,min,max)=>Number.isInteger(Number(value))&&Number(value)>=min&&Number(value)<=max?Number(value):fallback;
export function parallelConfig(env=process.env){return {
  asrConcurrency:integer(env.PILOT_ASR_CONCURRENCY,2,1,4),textConcurrency:integer(env.PILOT_TEXT_CONCURRENCY,3,1,6),
  reviewMode:reviewMode(env.PILOT_REVIEW),reviewTimeoutMs:integer(env.PILOT_REVIEW_TIMEOUT_MS,6000,1000,20000),
  requestTimeoutMs:integer(env.PILOT_REQUEST_TIMEOUT_MS,15000,1000,30000),targetMs:20000,maxQueued:12
};}

// Persist the source carry and its assignment to text jobs atomically. No model
// result is needed to choose the next source text, so translations can overlap.
export function planText(previous,job,flush=false,now=Date.now(),catalog=null){
  let state=structuredClone(previous||{buffer:'',context:[],textSequence:0});
  const works=[];
  const apply=(part,force)=>{const planned=planMonolingualText(state,part,force,now,catalog);state=planned.state;works.push(...planned.works);};
  // Old persisted Arabic-only jobs have no segments. Their interpretation must
  // remain stable on recovery; new multilingual ASR always supplies segments.
  const segments=job?.segments?resolveLanguages(job.segments,{previousLanguage:state.lastDetectedLanguage}):(job?.ar?[{text:job.ar,language:job.sourceLanguage||'ar',start:job.commitFrom??job.start,end:job.commitUntil??job.start+job.duration}]:[]);
  if(job&&clean(segments.map(s=>s.text).join(' '))!==clean(job.ar||''))throw new Error('Sprachabschnitte decken die Mitschrift nicht vollständig ab.');
  for(const segment of segments){
    const language=['ar','de'].includes(segment.language)?segment.language:'und';
    if(state.buffer&&(state.sourceLanguage||'ar')!==language)apply(null,true);
    state.sourceLanguage=language;
    if(language!=='und')state.lastDetectedLanguage=language;
    apply({...job,ar:segment.text,start:segment.start,commitFrom:segment.start,commitUntil:segment.end,duration:segment.end-segment.start},false);
  }
  // Silence still advances the carry deadline, including an empty final window.
  apply(job?{...job,ar:''}:null,flush);
  return {state,works,segments};
}

function planMonolingualText(previous,job,flush=false,now=Date.now(),catalog=null){
  const state=structuredClone(previous||{buffer:'',context:[],textSequence:0});
  if(job?.ar){
    if(!state.buffer){state.start=Math.max(0,job.commitFrom||job.start||0);state.capturedAt=job.capturedAt||now;}
    state.buffer=clean(`${state.buffer} ${job.ar}`);state.end=job.commitUntil??job.start+job.duration;
  }
  if(job&&state.buffer)state.end=job.commitUntil??job.start+job.duration;
  const works=[];
  while(state.buffer){
    const limit=550,slice=state.buffer.slice(0,limit),matches=[...slice.matchAll(/[.!?؟؛](?:\s|$)/gu)];
    let cut=matches.length?matches.at(-1).index+1:0;
    const forced=flush||state.buffer.length>limit||(state.end-state.start>=8);
    if(!cut&&!forced)break;
    if(!cut)cut=state.buffer.length<=limit?state.buffer.length:slice.lastIndexOf(' ');
    if(cut<=0){cut=state.buffer.indexOf(' ',limit);if(cut<0)cut=state.buffer.length;}
    if((state.sourceLanguage||'ar')==='ar'&&catalog){
      cut=catalog.safeCut(state.buffer,cut,{holdPartial:!flush&&state.end-state.start<30&&state.buffer.length<2200});
      if(cut===0)break;
    }
    const ar=state.buffer.slice(0,cut).trim();state.buffer=state.buffer.slice(cut).trim();
    const sourceLanguage=state.sourceLanguage||'ar';
    works.push({kind:'text',textSequence:++state.textSequence,sourceAr:ar,sourceText:ar,sourceLanguage,ar,contextAr:[...state.context],start:state.start,duration:Math.max(0,state.end-state.start),capturedAt:state.capturedAt,createdAt:now,status:'queued'});
    if(sourceLanguage==='ar')state.context=[...state.context,ar].slice(-2);
    if(!state.buffer){state.start=state.end;state.capturedAt=null;}
    else if(job){state.start=Math.max(state.start,job.start||0);state.capturedAt=job.capturedAt||state.capturedAt;}
  }
  return {state,works};
}

async function deadline(fn,parent,ms){
  const own=new AbortController(),signal=AbortSignal.any([parent,own.signal]);let timer,abort;
  const stopped=new Promise((_,reject)=>{abort=()=>reject(new Error(parent.aborted?'Verarbeitung abgebrochen.':'Zeitlimit überschritten.'));signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>own.abort(),ms);if(signal.aborted)abort();});
  try{return await Promise.race([Promise.resolve().then(()=>fn(signal)),stopped]);}
  finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
}

export class ParallelPipeline {
  constructor({journal,onReady,onDiagnostics=()=>{},onError,onDrain,client=new ContextClient(),recover=false,windowOptions,now=()=>Date.now(),config=parallelConfig()}){
    Object.assign(this,{journal,onReady,onDiagnostics,onError,onDrain,client,now,config});
    client.configureTiming?.(config);
    this.abort=new AbortController();this.closed=false;this.draining=recover;this.ready=true;this.scheduled=false;this.activeAsr=new Set();this.activeText=new Set();
    this.jobs=recover?journal.list():[];
    if(this.jobs.some(j=>!j.kind))throw new Error('Dieser Abschnitt verwendet die alte Pipeline. Bitte mit GEMINI_PIPELINE=transcribe erneut verarbeiten oder einen neuen Abschnitt starten.');
    this.sequence=Math.max(0,...this.jobs.map(j=>j.sequence));this.assembly=journal.assembly();this.finalAssembled=false;
    const audio=this.jobs.filter(j=>j.kind==='audio');
    this.stats={pipeline:'parallel',reviewMode:config.reviewMode,reviewModel:client.reviewModel||'gemini-helium',translateModel:client.translateModel||'test',audioBytes:recover?Math.round(Math.max(0,...audio.map(j=>j.start+j.duration))*32000):0,audioFrames:0,inputCharacters:audio.filter(j=>j.assembled).reduce((n,j)=>n+(j.ar?.length||0),0),outputCharacters:this.jobs.filter(j=>j.kind==='text'&&j.status==='done').reduce((n,j)=>n+(j.de?.length||0),0),drainStartedAt:recover?this.stamp():null,reason:null,targetMs:config.targetMs};
    this.windows=new AudioWindows(window=>this.enqueue(window),windowOptions||{minSeconds:4,maxSeconds:6,overlapSeconds:2});
    queueMicrotask(()=>{if(this.closed)return;this.onReady();this.notify();this.schedule();});
  }
  stamp(){return new Date(this.now()).toISOString();}
  audioJobs(){return this.jobs.filter(j=>j.kind==='audio').sort((a,b)=>a.sequence-b.sequence);}
  textJobs(){return this.jobs.filter(j=>j.kind==='text').sort((a,b)=>a.textSequence-b.textSequence);}
  diagnostics(){
    const open=this.jobs.filter(j=>j.status!=='done');
    return {...this.stats,requestStats:this.client.requestStats?.()||[],audioSeconds:this.stats.audioBytes/32000,bufferedSeconds:this.windows.bytes.length/32000,pendingInput:this.assembly.buffer||'',pendingOutput:'',queued:open.length,
      asrActive:this.activeAsr.size,textActive:this.activeText.size,asrConcurrency:this.config.asrConcurrency,textConcurrency:this.config.textConcurrency,
      asrQueued:open.filter(j=>j.kind==='audio').length,textQueued:open.filter(j=>j.kind==='text').length,
      oldestPendingMs:open.length?Math.max(0,...open.map(j=>this.now()-(j.capturedAt||j.createdAt||this.now()))):0,
      jobs:this.jobs.slice(-24).map(({id,kind,sequence,textSequence,start,duration,status,stage,attempts,ar,de,sourceLanguage,outputKind,error,asrMs,translateMs,reviewMs,review,latencyMs})=>({id,kind,sequence,textSequence,start,duration,status,stage,attempts,ar,de,sourceLanguage,outputKind,error,asrMs,translateMs,reviewMs,review,latencyMs})),observedAt:this.stamp()};
  }
  notify(){this.onDiagnostics(this.diagnostics());}
  enqueue(window){
    const capturedAt=this.now()-window.duration*1000;
    this.jobs.push(this.journal.create({...window,kind:'audio',sequence:++this.sequence,status:'queued',capturedAt,createdAt:this.now()}));this.schedule();
  }
  send(bytes){
    if(this.closed||this.draining)return;
    this.stats.audioFrames++;this.stats.audioBytes+=bytes.length;this.stats.lastAudioAt=this.stamp();
    let energy=0;for(let i=0;i<bytes.length;i+=2)energy+=(bytes.readInt16LE(i)/32768)**2;
    if(Math.sqrt(energy/(bytes.length/2))>.01)this.stats.lastSignalAt=this.stamp();
    this.windows.push(bytes);
    if(this.audioJobs().filter(j=>!j.assembled).length>this.config.maxQueued||this.textJobs().filter(j=>j.status!=='done').length>this.config.maxQueued){this.fail(new Error('Verarbeitungsrückstau. Audio und Text sind gesichert; ausstehende Aufträge erneut verarbeiten.'));return;}
    if(!this.lastNotify||this.now()-this.lastNotify>1000){this.lastNotify=this.now();this.notify();}
  }
  confirmInputFlush(){this.stats.inputFlushAt=this.stamp();this.notify();}
  checkpoint(){if(this.closed)return;this.draining=true;this.windows.cut(true);}
  drain(){if(this.closed||this.draining)return;this.stats.drainStartedAt=this.stamp();this.checkpoint();this.notify();this.schedule();}
  schedule(){if(this.closed||this.scheduled)return;this.scheduled=true;queueMicrotask(()=>{this.scheduled=false;if(this.closed)return;try{this.tick();}catch(e){this.fail(e);}});}
  tick(){
    for(const job of this.audioJobs()){
      if(job.assembled)continue;if(!job.transcribed)break;
      const {state,works,segments}=planText(this.assembly,job,false,this.now(),this.client.catalog);
      if(job.segments)job.segments=segments;
      const created=this.journal.assemble(job,state,works.map(w=>({...w,sequence:++this.sequence})));
      job.assembled=true;job.status='done';this.jobs.push(...created);this.assembly=state;
      this.stats.inputCharacters+=job.ar?.length||0;this.stats.lastInputAt=this.stamp();
    }
    if(this.draining&&!this.finalAssembled&&this.audioJobs().every(j=>j.assembled)){
      const {state,works}=planText(this.assembly,null,true,this.now(),this.client.catalog);
      this.jobs.push(...this.journal.assemble(null,state,works.map(w=>({...w,sequence:++this.sequence}))));this.assembly=state;this.finalAssembled=true;
    }
    // Publication is ordered even when ASR, translation and review finish out of order.
    for(const job of this.textJobs()){
      if(job.status==='done')continue;if(job.status!=='ready')break;
      const completed={...job,status:'done',publishedAt:this.now(),latencyMs:this.now()-job.capturedAt};
      this.journal.complete(completed);Object.assign(job,completed);this.stats.outputCharacters+=job.de?.length||0;this.stats.lastOutputAt=this.stamp();
    }
    for(const job of this.audioJobs()){
      if(this.activeAsr.size>=this.config.asrConcurrency)break;
      if(!job.transcribed&&!this.activeAsr.has(job.id))this.launch(job,'asr');
    }
    for(const job of this.textJobs()){
      if(this.activeText.size>=this.config.textConcurrency)break;
      if(!['ready','done'].includes(job.status)&&!this.activeText.has(job.id))this.launch(job,'text');
    }
    this.notify();
    if(this.draining&&this.finalAssembled&&!this.activeAsr.size&&!this.activeText.size&&this.jobs.every(j=>j.status==='done')){
      this.stats.reason='completed';this.stats.closedAt=this.stamp();this.notify();const report=this.diagnostics();this.closed=true;this.abort.abort();this.onDrain(report);
    }
  }
  launch(job,type){
    const active=type==='asr'?this.activeAsr:this.activeText;active.add(job.id);
    void (type==='asr'?this.recognize(job):this.processText(job)).catch(error=>{
      if(this.closed)return;
      try{job.status='failed';job.error=error.message;this.journal.update(job);}catch{error=new Error('Verarbeitungszustand konnte nicht gespeichert werden.');}
      this.fail(error);
    }).finally(()=>{active.delete(job.id);this.schedule();});
  }
  async step(job,stage,fn){
    for(let attempt=1;attempt<=2;attempt++){
      if(this.closed)throw new Error('Verarbeitung abgebrochen.');
      Object.assign(job,{status:stage,stage,attempts:attempt,error:null});this.journal.update(job);this.notify();
      try{return await (this.client.managesRequestTimeout?fn(this.abort.signal):deadline(fn,this.abort.signal,this.config.requestTimeoutMs));}catch(error){if(this.closed||error.retryable===false||attempt===2)throw error;}
    }
  }
  async recognize(job){
    const began=this.now();const result=await this.step(job,'transcribing',signal=>this.client.transcribe(this.journal.audio(job.id),job,signal));
    if(this.closed)return;
    Object.assign(job,{ar:result.text,rawAr:result.raw,wordTimings:result.words,segments:result.segments,asrUsage:result.usage,transcribed:true,status:'transcribed',asrMs:this.now()-began});this.journal.update(job);
  }
  async processText(job){
    const sourceLanguage=job.sourceLanguage||'ar';
    if(sourceLanguage!=='ar'){
      // Reconstruct from the immutable source on every retry. German never goes
      // through translation/review; unclear language is held for human review.
      const german=sourceLanguage==='de',outputKind=german?'original':'unresolved';
      const items=[{ar:job.sourceAr,de:job.sourceAr,complete:german,sourceLanguage,outputKind}];
      Object.assign(job,{items,draftItems:items,de:job.sourceAr,sourceLanguage,outputKind,translateMs:0,reviewMs:0,review:{verdict:german?'original':'uncertain',reason:german?'Deutsche Originalrede unverändert übernommen.':'Sprache fehlt, ist widersprüchlich oder wird nicht unterstützt. Originaltext bitte mit der Aufnahme prüfen.',mode:'source',model:null},status:'ready',error:null});
      this.journal.update(job);return;
    }
    if(!job.draftItems){
      const began=this.now();const result=await this.step(job,'translating',signal=>this.client.translate(job.sourceAr,job.contextAr,true,signal));if(this.closed)return;
      Object.assign(job,{draftItems:result.items,translationUsage:result.usage,translateMs:this.now()-began,status:'translated'});this.journal.update(job);
    }
    let items=job.draftItems.map(item=>({...item}));
    if(this.config.reviewMode!=='off'&&!job.review){
      const began=this.now();job.status='reviewing';job.stage='reviewing';this.journal.update(job);this.notify();
      try{
        const nextJob=this.textJobs().find(j=>j.textSequence===job.textSequence+1);
        const next=nextJob?((nextJob.sourceLanguage||'ar')==='ar'?nextJob.sourceAr:''):((this.assembly.sourceLanguage||'ar')==='ar'?this.assembly.buffer||'':'');
        const context={before:job.contextAr,after:next};
        const checked=await (this.client.managesRequestTimeout?this.client.review(job.sourceAr,job.draftItems,context,this.abort.signal):deadline(signal=>this.client.review(job.sourceAr,job.draftItems,context,signal),this.abort.signal,this.config.reviewTimeoutMs));
        if(this.closed)return;
        job.review={...checked,mode:this.config.reviewMode,model:this.client.reviewModel||'gemini-helium'};
      }catch(error){if(this.closed)return;if(error.rateLimited)throw error;job.review={verdict:'unavailable',reason:error.message,mode:this.config.reviewMode,model:this.client.reviewModel||'gemini-helium'};}
      job.reviewMs=this.now()-began;this.journal.update(job);
    }
    if(this.closed)return;
    if(job.review){
      if(this.config.reviewMode==='auto'&&['pass','rewrite'].includes(job.review.verdict))items=job.review.items;
      if(['uncertain','unavailable'].includes(job.review.verdict))items=items.map(item=>({...item,complete:false}));
    }
    // Persisted source quotes stay immutable even if a retry uses a different
    // text client or the local corpus has since been disabled/updated.
    items=items.map((item,i)=>job.draftItems[i]?.quran||job.draftItems[i]?.quranPending?{...job.draftItems[i],complete:job.draftItems[i].complete&&item.complete}:item);
    items=items.map(item=>({...item,sourceLanguage:'ar',outputKind:item.quran?'quotation':'translation'}));
    Object.assign(job,{items,sourceLanguage:'ar',outputKind:'translation',de:items.map(x=>x.de).join('\n'),status:'ready',error:null});this.journal.update(job);
  }
  fail(error){
    if(this.closed)return;
    try{this.checkpoint();}catch{error=new Error(`${error.message} Letzter Audiopuffer konnte nicht gesichert werden.`);}
    this.stats.reason='error';this.stats.error=error.message;this.stats.closedAt=this.stamp();
    try{this.notify();}finally{this.close();this.onError(error.message);}
  }
  close(){if(this.closed)return;this.closed=true;this.abort.abort();}
}
