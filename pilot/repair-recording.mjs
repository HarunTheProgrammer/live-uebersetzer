import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {selectTranscript} from './transcribe.mjs';

// Copy first. Never rewrite the evidence or a running file test in place.
export function repairRecording(source,target){
  if(resolve(source)===resolve(target)||existsSync(target))throw new Error('Ziel muss ein neuer, separater Testordner sein.');
  const manifest=JSON.parse(readFileSync(join(source,'manifest.json'),'utf8'));
  const input=new DatabaseSync(join(source,'pipeline.sqlite'),{readOnly:true});
  try{
    const state=JSON.parse(input.prepare('SELECT body FROM state WHERE id=1').get().body);
    if(state.streamId)throw new Error('Dateitest ist noch aktiv. Zuerst regulär beenden.');
    mkdirSync(target,{recursive:true});input.prepare('VACUUM INTO ?').run(resolve(target,'pipeline.sqlite'));
  }finally{input.close();}
  const db=new DatabaseSync(join(target,'pipeline.sqlite'));let reused=0,remaining=0;
  try{
    db.exec('BEGIN IMMEDIATE');
    const state=JSON.parse(db.prepare('SELECT body FROM state WHERE id=1').get().body);
    const rows=db.prepare('SELECT id,body,length(audio) bytes FROM audio_jobs WHERE section_id=? ORDER BY sequence').all(state.sectionId);
    for(const row of rows){
      const job=JSON.parse(row.body);
      if(job.kind!=='audio'){db.prepare('DELETE FROM audio_jobs WHERE id=?').run(row.id);continue;}
      if(job.transcribed){
        if(job.wordTimings?.length&&(!job.segments?.length||job.segments.every(s=>!s.languageCode||s.languageCode==='und'))){
          const selected=selectTranscript({candidates:[{finishReason:'STOP',content:{parts:[{text:job.rawAr||job.ar,audioTranscription:{words:job.wordTimings}}]}}]},job,{multilingual:true});
          if(selected.text!==job.ar)throw new Error(`Gespeicherte Wortzeitstempel weichen vom Original ab: ${job.sequence}`);
          job.segments=selected.segments;
        }
        reused++;
      }else{if(!row.bytes)throw new Error(`Ausstehendes Audiofenster ${job.sequence} fehlt; Original bleibt unverändert.`);remaining++;}
      Object.assign(job,{assembled:false,status:job.transcribed?'transcribed':'queued',error:null,attempts:0});delete job.stage;
      db.prepare('UPDATE audio_jobs SET body=? WHERE id=?').run(JSON.stringify(job),row.id);
    }
    db.prepare('DELETE FROM pipeline_assembly WHERE section_id=?').run(state.sectionId);
    Object.assign(state,{mode:'pause',transport:'idle',streamId:null,lines:[],arabic:[],reports:[],diagnostics:null,usage:null,notice:'Gespeicherte Mitschrift wird neu zugeordnet.',revision:state.revision+1});
    db.prepare('UPDATE state SET body=? WHERE id=1').run(JSON.stringify(state));
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}finally{db.close();}
  const repaired={...manifest,repairVersion:2,repairedAt:new Date().toISOString(),previousTest:basename(source),reusedTranscripts:reused,remainingAudioWindows:remaining};
  writeFileSync(join(target,'manifest.json'),JSON.stringify(repaired,null,2));
  return repaired;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [source,target]=process.argv.slice(2);
  if(!source||!target)throw new Error('Aufruf: node pilot/repair-recording.mjs ALTER_ORDNER NEUER_ORDNER');
  console.log(JSON.stringify(repairRecording(resolve(source),resolve(target)),null,2));
}
