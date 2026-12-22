import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export class PilotError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const reject = (status, message) => { throw new PilotError(status, message); };
export class Store {
  constructor(path) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    // Keep ownership for this single-instance pilot. A second process must not
    // invalidate the active sender while opening the same database.
    try { this.db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, body TEXT NOT NULL, result TEXT NOT NULL);'); }
    catch(error) { this.db.close(); throw error; }
    this.db.exec('CREATE TABLE IF NOT EXISTS audio_jobs (id TEXT PRIMARY KEY, section_id TEXT NOT NULL, sequence INTEGER NOT NULL, body TEXT NOT NULL, audio BLOB, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS audio_jobs_section ON audio_jobs(section_id,sequence);');
    this.db.exec('CREATE TABLE IF NOT EXISTS pipeline_assembly (section_id TEXT PRIMARY KEY, body TEXT NOT NULL);');
    this.purgeAudio();
    if (!this.db.prepare('SELECT id FROM state WHERE id=1').get()) {
      this.save({sessionId:randomUUID(),sectionId:null,section:0,revision:0,mode:'pause',transport:'idle',streamId:null,lines:[],arabic:[],notice:'Bereit für eine betreute Probe.',usage:null});
    }
    const state = this.get();
    if (state.streamId || state.mode === 'live') {
      if(state.diagnostics)this.preserveRemainders(state,{...state.diagnostics,reason:'restart',closedAt:new Date().toISOString()});
      state.streamId = null; state.transport = 'error'; state.mode = 'pause';
      state.notice = 'Server neu gestartet. Regie muss die Übertragung neu beginnen.';
      state.revision++; this.save(state);
    }else if(state.mode!=='stopped'&&state.transport==='idle'&&['transcribe','parallel'].includes(state.diagnostics?.pipeline)&&state.diagnostics.reason==='error'&&this.pipelineJobs(state.sectionId).some(job=>job.status!=='done')){
      // Older versions allowed Pause to hide a failed queue and its retry button.
      state.transport='error';state.notice='Verarbeitung unterbrochen. Gespeicherte Audioaufträge erneut verarbeiten.';
      state.revision++;this.save(state);
    }
  }
  get() { return JSON.parse(this.db.prepare('SELECT body FROM state WHERE id=1').get().body); }
  save(state) { this.db.prepare('INSERT OR REPLACE INTO state(id,body) VALUES(1,?)').run(JSON.stringify(state)); }
  snapshot(role, engine) {
    const s = this.get();
    const lines = s.mode === 'stopped'||(role==='reader'&&['connecting','error'].includes(s.transport)) ? [] : s.lines.filter(l=>l.sectionId===s.sectionId);
    const base = {sessionId:s.sessionId,sectionId:s.sectionId,section:s.section,revision:s.revision,mode:s.mode,transport:s.transport,notice:s.notice,engine};
    if (role === 'reader') return {...base,lines:lines.map(l=>({id:l.id,number:l.number,version:l.version,status:l.status,at:l.at,de:l.status==='held'?'Wird geprüft':l.de,correction:l.status==='held'?null:l.correction,quran:l.status==='held'?null:l.quran??null,sourceLanguage:l.status==='held'?null:l.sourceLanguage??null,outputKind:l.status==='held'?null:l.outputKind??null}))};
    return {...base,streamId:s.streamId,lines,arabic:s.arabic.filter(a=>a.sectionId===s.sectionId),usage:s.usage,diagnostics:s.diagnostics??null,reports:(s.reports||[]).filter(r=>r.sectionId!==s.sectionId).slice(-5)};
  }
  action(role, actor, a, lineId) {
    if (!a || typeof a.actionId !== 'string' || a.actionId.length>100 || !a.actionId) reject(400,'Ungültige Befehlskennung.');
    if (lineId ? role!=='moderator' : !(role==='director'||(role==='moderator'&&a.type==='stop'))) reject(403,'Für diese Aktion fehlt die Berechtigung.');
    const body = JSON.stringify({role,actor,lineId:lineId||null,a});
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.db.prepare('SELECT body,result FROM actions WHERE id=?').get(a.actionId);
      if(previous){if(previous.body!==body) reject(409,'Befehlskennung bereits anders verwendet.'); this.db.exec('COMMIT'); return {...JSON.parse(previous.result),duplicate:true};}
      const s=this.get();
      if(a.sessionId!==s.sessionId) reject(409,'Die Sitzung wurde abgelöst.');
      if(lineId){
        const l=s.lines.find(l=>l.id===lineId);
        if(!l||a.sectionId!==s.sectionId||l.sectionId!==s.sectionId||a.expectedVersion!==l.version) reject(409,'Zeile oder Version veraltet. Bitte erneut prüfen.');
        if(s.mode==='stopped') reject(409,'Die Anzeige ist gestoppt.');
        if(!['hold','release','correct'].includes(a.type)) reject(400,'Unbekannte Zeilenaktion.');
        if(a.type==='correct'){
          if(typeof a.de!=='string'||!a.de.trim()||a.de.length>700||a.de.trim()===l.de||typeof a.reason!=='string'||!a.reason.trim()||a.reason.length>140) reject(422,'Korrektur benötigt geänderten Text (maximal 700 Zeichen) und Grund (maximal 140 Zeichen).');
          l.history.push({de:l.de,quran:l.quran??null,version:l.version,at:new Date().toISOString()});
          l.quran=null; // An edited translation is no longer an exact source quotation.
          l.de=a.de.trim(); l.status='corrected';
          l.correction={reason:a.reason.trim(),time:new Date().toISOString(),revision:s.revision+1};
        }else if(a.type==='hold') l.status='held';
        else l.status=l.correction?'corrected':'live';
        l.version++; l.edited=true;
      }else{
          if(!['start','restart','retry','pause','german','stop'].includes(a.type)) reject(400,'Unbekannter Sitzungsbefehl.');
        if(s.mode==='stopped'&&!['stop','restart'].includes(a.type)) reject(409,'Nur die Regie kann die gestoppte Anzeige ausdrücklich neu starten.');
        if(a.type!=='stop'&&a.sectionId!==s.sectionId) reject(409,'Abschnitt veraltet. Bitte die aktuelle Anzeige abwarten.');
          if(a.type==='retry'){
            if(s.streamId||s.mode==='live'||s.mode==='stopped') reject(409,'Wiederholen ist nur bei beendeter oder pausierter Übertragung möglich.');
            const jobs=this.pipelineJobs(s.sectionId);
            const assembly=this.db.prepare('SELECT body FROM pipeline_assembly WHERE section_id=?').get(s.sectionId);
            if(!jobs.some(j=>j.status!=='done')&&!jobs.at(-1)?.pendingAfter&&!(assembly&&JSON.parse(assembly.body).buffer)) reject(409,'Keine ausstehenden Aufträge.');
            s.streamId=randomUUID();s.mode='pause';s.transport='draining';s.notice='Ausstehende Transkriptionen und Übersetzungen werden erneut verarbeitet.';
          }else if(a.type==='start'||a.type==='restart'){
          if(s.streamId||s.transport==='draining') reject(409,'Es gibt bereits eine Sendeberechtigung.');
          if(s.mode==='stopped'&&a.type!=='restart') reject(409,'Ein ausdrücklicher Neustart ist erforderlich.');
          s.section++;s.sectionId=randomUUID();s.streamId=randomUUID();s.mode='live';s.transport='connecting';s.notice='Tonverbindung wird aufgebaut.';
          s.diagnostics=null;s.usage=null;
        }else{
          const preserveError=a.type!=='stop'&&!s.streamId&&s.transport==='error';
          s.mode=a.type==='stop'?'stopped':a.type;s.transport=preserveError?'error':s.streamId&&a.type!=='stop'?'draining':'idle';
          if(a.type==='stop'){
            if(s.streamId&&s.diagnostics)this.preserveRemainders(s,{...s.diagnostics,reason:'stopped',closedAt:new Date().toISOString()});
            s.streamId=null;
          }
          if(!preserveError)s.notice={pause:'Pause',german:'Übersetzung im Saal oder Fragerunde',stop:'Anzeige gestoppt'}[a.type];
        }
      }
      s.revision++;this.save(s);
      const result={sessionId:s.sessionId,sectionId:s.sectionId,streamId:s.streamId,revision:s.revision,transport:s.transport};
      this.db.prepare('INSERT INTO actions(id,body,result) VALUES(?,?,?)').run(a.actionId,body,JSON.stringify(result));
      this.db.exec('COMMIT');return result;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  updateStream(streamId, fn) {
    const s=this.get();if(!streamId||s.streamId!==streamId||s.mode==='stopped') return false;
    fn(s);s.revision++;this.save(s);return true;
  }
  append(streamId, text, source='de') {
    if(typeof text!=='string'||!text.trim())return false;
    return this.updateStream(streamId,s=>{
      if(source==='ar') {s.arabic.push({id:randomUUID(),sectionId:s.sectionId,text,at:new Date().toISOString()});return;}
      s.lines.push({id:randomUUID(),sectionId:s.sectionId,number:s.lines.filter(l=>l.sectionId===s.sectionId).length+1,version:1,status:'live',de:text,at:new Date().toISOString(),correction:null,edited:false,history:[]});
    });
  }
  preserveRemainders(s,report){
    const streamId=s.streamId;
    if((s.reports||[]).some(r=>r.streamId===streamId))return;
    const saved={...report,streamId,sectionId:s.sectionId,section:s.section,remainderLineIds:[]};
    if(['transcribe','parallel'].includes(report.pipeline)){
      s.diagnostics=saved;s.reports=[...(s.reports||[]),saved];return;
    }
    // Nothing incomplete is published automatically. Existing moderation actions
    // can release/correct these held lines after the original audio is checked.
    let remaining=report.pendingOutput?.trim()||'';
    while(remaining){
      const boundary=remaining.lastIndexOf(' ',650);
      const length=remaining.length>650?(boundary>0?boundary:650):remaining.length;
      const line={id:randomUUID(),sectionId:s.sectionId,number:s.lines.filter(l=>l.sectionId===s.sectionId).length+1,version:1,status:'held',de:remaining.slice(0,length),at:new Date().toISOString(),correction:null,edited:false,history:[],incomplete:true};
      s.lines.push(line);saved.remainderLineIds.push(line.id);remaining=remaining.slice(length).trim();
    }
    if(report.pendingInput?.trim())s.arabic.push({id:randomUUID(),sectionId:s.sectionId,text:report.pendingInput.trim(),at:new Date().toISOString(),incomplete:true});
    s.diagnostics=saved;s.reports=[...(s.reports||[]),saved];
  }
  finishStream(streamId,report,errorMessage){
    return this.updateStream(streamId,s=>{
      this.preserveRemainders(s,report);
      s.streamId=null;s.transport=errorMessage?'error':'idle';
      if(errorMessage){s.mode='pause';s.notice=errorMessage;}
      else s.notice=s.mode==='german'?'Übersetzung im Saal oder Fragerunde':'Pause';
      if(['transcribe','parallel'].includes(report.pipeline)&&report.reason==='completed')s.notice+=' · Alle Audioaufträge abgeschlossen.';
      if(['transcribe','parallel'].includes(report.pipeline)&&report.reason==='error')s.notice+=' · Aufträge gespeichert; erneute Verarbeitung möglich.';
      if(report.pendingOutput?.trim())s.notice+=' · Deutscher Resttext zur Prüfung gespeichert.';
      else if(report.pendingInput?.trim())s.notice+=' · Rest der Originalmitschrift intern gespeichert.';
      if(report.reason==='timeout')s.notice+=' · Nachlaufgrenze erreicht; weitere Ausgabe nicht ausgeschlossen.';
    });
  }
  pipelineJobs(sectionId){return this.db.prepare('SELECT body FROM audio_jobs WHERE section_id=? ORDER BY sequence').all(sectionId).map(row=>JSON.parse(row.body));}
  purgeAudio(){this.db.prepare('UPDATE audio_jobs SET audio=NULL WHERE audio IS NOT NULL AND created_at < ?').run(Date.now()-86400000);}
  pipelineJournal(streamId,sectionId){
    const active=()=>{const s=this.get();if(s.streamId!==streamId||s.sectionId!==sectionId||s.mode==='stopped')throw new Error('Audioauftrag gehört nicht mehr zur aktiven Übertragung.');return s;};
    const update=job=>{this.db.prepare('UPDATE audio_jobs SET body=? WHERE id=? AND section_id=?').run(JSON.stringify(job),job.id,sectionId);};
    const transaction=fn=>{this.db.exec('BEGIN IMMEDIATE');try{fn();this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}};
    return {
      list:()=>this.pipelineJobs(sectionId),
      assembly:()=>{const row=this.db.prepare('SELECT body FROM pipeline_assembly WHERE section_id=?').get(sectionId);return row?JSON.parse(row.body):{buffer:'',context:[],textSequence:0};},
      assemble:(audioJob,assembly,works)=>{
        const created=[];
        transaction(()=>{
          const s=active();
          if(audioJob){
            update({...audioJob,assembled:true,status:'done'});
            if(audioJob.ar&&!s.arabic.some(a=>a.chunkId===audioJob.id))s.arabic.push({id:randomUUID(),sectionId,chunkId:audioJob.id,chunkNumber:audioJob.sequence,text:audioJob.ar,segments:audioJob.segments??null,at:new Date().toISOString()});
            this.db.prepare('UPDATE audio_jobs SET audio=NULL WHERE id=? AND section_id=?').run(audioJob.id,sectionId);
          }
          for(const data of works){const job={...data,id:randomUUID(),sectionId};this.db.prepare('INSERT INTO audio_jobs(id,section_id,sequence,body,audio,created_at) VALUES(?,?,?,?,NULL,?)').run(job.id,sectionId,job.sequence,JSON.stringify(job),Date.now());created.push(job);}
          this.db.prepare('INSERT OR REPLACE INTO pipeline_assembly(section_id,body) VALUES(?,?)').run(sectionId,JSON.stringify(assembly));
          s.revision++;this.save(s);
        });
        return created;
      },
      create:({pcm,...data})=>{active();const job={...data,id:randomUUID(),sectionId};this.db.prepare('INSERT INTO audio_jobs(id,section_id,sequence,body,audio,created_at) VALUES(?,?,?,?,?,?)').run(job.id,sectionId,job.sequence,JSON.stringify(job),pcm||null,Date.now());return job;},
      update:job=>{active();update(job);},
      audio:id=>{const row=this.db.prepare('SELECT audio,created_at FROM audio_jobs WHERE id=? AND section_id=?').get(id,sectionId);if(!row?.audio||Date.now()-row.created_at>86400000)throw new Error('Gesicherte Aufnahme nicht mehr verfügbar.');return Buffer.from(row.audio);},
      transcript:job=>transaction(()=>{const s=active();update(job);if(job.ar&&!s.arabic.some(a=>a.chunkId===job.id)){s.arabic.push({id:randomUUID(),sectionId,chunkId:job.id,chunkNumber:job.sequence,text:job.ar,at:new Date().toISOString()});s.revision++;this.save(s);}}),
      complete:job=>transaction(()=>{
        const s=active();update(job);
        this.db.prepare('UPDATE audio_jobs SET audio=NULL WHERE id=?').run(job.id);
        if(!s.lines.some(l=>l.chunkId===job.id))for(const item of job.items||[]){
          let text=item.quran?item.de:item.de.trim();while(text){let n=!item.quran&&text.length>650?text.lastIndexOf(' ',650):text.length;if(n<1)n=Math.min(text.length,650);
            s.lines.push({id:randomUUID(),sectionId,chunkId:job.id,chunkNumber:job.sequence,number:s.lines.filter(l=>l.sectionId===sectionId).length+1,version:1,de:text.slice(0,n),sourceText:item.ar,sourceLanguage:item.sourceLanguage??job.sourceLanguage??'ar',outputKind:item.outputKind??(item.quran?'quotation':'translation'),sourceStart:job.start,sourceEnd:job.start+job.duration,quran:item.quran??null,status:item.complete?'live':'held',incomplete:!item.complete,review:job.review?{verdict:job.review.verdict,reason:job.review.reason,mode:job.review.mode,model:job.review.model}:null,at:new Date().toISOString(),correction:null,edited:false,history:[]});text=text.slice(n).trim();
          }
        }
        s.revision++;this.save(s);
      })
    };
  }
  close(){this.db.close();}
}
