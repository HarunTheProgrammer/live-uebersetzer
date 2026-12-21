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
    if (!this.db.prepare('SELECT id FROM state WHERE id=1').get()) {
      this.save({sessionId:randomUUID(),sectionId:null,section:0,revision:0,mode:'pause',transport:'idle',streamId:null,lines:[],arabic:[],notice:'Bereit für eine betreute Probe.',usage:null});
    }
    const state = this.get();
    if (state.streamId || state.mode === 'live') {
      if(state.diagnostics)this.preserveRemainders(state,{...state.diagnostics,reason:'restart',closedAt:new Date().toISOString()});
      state.streamId = null; state.transport = 'error'; state.mode = 'pause';
      state.notice = 'Server neu gestartet. Regie muss die Übertragung neu beginnen.';
      state.revision++; this.save(state);
    }
  }
  get() { return JSON.parse(this.db.prepare('SELECT body FROM state WHERE id=1').get().body); }
  save(state) { this.db.prepare('INSERT OR REPLACE INTO state(id,body) VALUES(1,?)').run(JSON.stringify(state)); }
  snapshot(role, engine) {
    const s = this.get();
    const lines = s.mode === 'stopped'||(role==='reader'&&['connecting','error'].includes(s.transport)) ? [] : s.lines.filter(l=>l.sectionId===s.sectionId);
    const base = {sessionId:s.sessionId,sectionId:s.sectionId,section:s.section,revision:s.revision,mode:s.mode,transport:s.transport,notice:s.notice,engine};
    if (role === 'reader') return {...base,lines:lines.map(l=>({id:l.id,number:l.number,version:l.version,status:l.status,at:l.at,de:l.status==='held'?'Wird geprüft':l.de,correction:l.status==='held'?null:l.correction}))};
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
          l.history.push({de:l.de,version:l.version,at:new Date().toISOString()});
          l.de=a.de.trim(); l.status='corrected';
          l.correction={reason:a.reason.trim(),time:new Date().toISOString(),revision:s.revision+1};
        }else if(a.type==='hold') l.status='held';
        else l.status=l.correction?'corrected':'live';
        l.version++; l.edited=true;
      }else{
        if(!['start','restart','pause','german','stop'].includes(a.type)) reject(400,'Unbekannter Sitzungsbefehl.');
        if(s.mode==='stopped'&&!['stop','restart'].includes(a.type)) reject(409,'Nur die Regie kann die gestoppte Anzeige ausdrücklich neu starten.');
        if(a.type!=='stop'&&a.sectionId!==s.sectionId) reject(409,'Abschnitt veraltet. Bitte die aktuelle Anzeige abwarten.');
        if(a.type==='start'||a.type==='restart'){
          if(s.streamId||s.transport==='draining') reject(409,'Es gibt bereits eine Sendeberechtigung.');
          if(s.mode==='stopped'&&a.type!=='restart') reject(409,'Ein ausdrücklicher Neustart ist erforderlich.');
          s.section++;s.sectionId=randomUUID();s.streamId=randomUUID();s.mode='live';s.transport='connecting';s.notice='Tonverbindung wird aufgebaut.';
          s.diagnostics=null;s.usage=null;
        }else{
          s.mode=a.type==='stop'?'stopped':a.type;s.transport=s.streamId&&a.type!=='stop'?'draining':'idle';
          if(a.type==='stop'){
            if(s.streamId&&s.diagnostics)this.preserveRemainders(s,{...s.diagnostics,reason:'stopped',closedAt:new Date().toISOString()});
            s.streamId=null;
          }
          s.notice={pause:'Pause',german:'Übersetzung im Saal oder Fragerunde',stop:'Anzeige gestoppt'}[a.type];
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
      if(report.pendingOutput?.trim())s.notice+=' · Deutscher Resttext zur Prüfung gespeichert.';
      else if(report.pendingInput?.trim())s.notice+=' · Arabischer Resttext intern gespeichert.';
      if(report.reason==='timeout')s.notice+=' · Nachlaufgrenze erreicht; weitere Ausgabe nicht ausgeschlossen.';
    });
  }
  close(){this.db.close();}
}
