import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store} from './store.mjs';
const action=(s,type,extra={})=>({actionId:randomUUID(),sessionId:s.get().sessionId,sectionId:s.get().sectionId,type,...extra});
const start=s=>{const result=s.action('director','d',action(s,'start'));s.updateStream(result.streamId,x=>{x.transport='ready';});return result;};
const conflict=e=>e.status===409;

test('only director starts; moderator can stop but reader cannot mutate',()=>{
  const s=new Store(':memory:');try{
    for(const role of ['reader','moderator'])assert.throws(()=>s.action(role,'x',action(s,'start')),e=>e.status===403);
    start(s);assert.throws(()=>s.action('reader','r',action(s,'stop')),e=>e.status===403);
    s.action('moderator','m',action(s,'stop'));assert.equal(s.get().mode,'stopped');
  }finally{s.close();}
});
test('held reader snapshot contains neither previous text, Arabic nor correction history',()=>{
  const s=new Store(':memory:');try{
    const {streamId}=start(s);s.append(streamId,'Private Arabic context','ar');s.append(streamId,'Wrong text.');let line=s.get().lines[0];
    s.action('moderator','m',action(s,'correct',{expectedVersion:line.version,de:'Correct text.',reason:'Private correction reason'}),line.id);
    line=s.get().lines[0];s.action('moderator','m',action(s,'hold',{expectedVersion:line.version}),line.id);
    const data=JSON.stringify(s.snapshot('reader','demo'));for(const privateText of ['Wrong text','Correct text','Private','history','arabic'])assert.ok(!data.includes(privateText));
    assert.equal(s.snapshot('reader','demo').lines[0].de,'Wird geprüft');
    line=s.get().lines[0];s.action('moderator','m',action(s,'release',{expectedVersion:line.version}),line.id);
    assert.equal(s.snapshot('reader','demo').lines[0].de,'Correct text.');assert.equal(s.snapshot('reader','demo').lines[0].status,'corrected');
  }finally{s.close();}
});
test('exact idempotence; reuse with a different payload and stale edits conflict',()=>{
  const s=new Store(':memory:');try{
    const a=action(s,'start');const result=s.action('director','d',a);assert.equal(s.action('director','d',a).duplicate,true);assert.equal(s.get().section,1);
    assert.throws(()=>s.action('director','d',{...a,type:'pause'}),conflict);
    s.append(result.streamId,'Original.');const line=s.get().lines[0];const hold=action(s,'hold',{expectedVersion:1});s.action('moderator','m',hold,line.id);
    assert.equal(s.action('moderator','m',hold,line.id).duplicate,true);
    assert.throws(()=>s.action('moderator','m',action(s,'correct',{expectedVersion:1,de:'New.',reason:'Reason'}),line.id),conflict);
    assert.equal(s.get().lines[0].version,2);
  }finally{s.close();}
});
test('stop wins over late results and stale pause; only explicit director restart restores output',()=>{
  const s=new Store(':memory:');try{
    const {streamId}=start(s);s.append(streamId,'Old.');s.action('moderator','m',action(s,'stop'));
    assert.equal(s.append(streamId,'Late.'),false);assert.deepEqual(s.snapshot('reader','demo').lines,[]);
    for(const type of ['pause','german','start'])assert.throws(()=>s.action('director','d',action(s,type)),conflict);
    assert.throws(()=>s.action('moderator','m',action(s,'restart')),e=>e.status===403);
    const next=s.action('director','d',action(s,'restart'));assert.notEqual(next.streamId,streamId);assert.notEqual(next.sectionId,s.get().lines[0].sectionId);
    assert.equal(s.append(streamId,'Very late.'),false);assert.deepEqual(s.snapshot('reader','demo').lines,[]);
  }finally{s.close();}
});
test('pause drains only the current stream; a second sender cannot start',()=>{
  const s=new Store(':memory:');try{
    const {streamId}=start(s);assert.throws(()=>start(s),conflict);s.action('director','d',action(s,'pause'));
    assert.equal(s.get().transport,'draining');assert.throws(()=>start(s),conflict);assert.equal(s.append(streamId,'Final sentence.'),true);
    s.updateStream(streamId,x=>{x.streamId=null;x.transport='idle';});assert.equal(s.append(streamId,'Too late.'),false);start(s);
    assert.equal(s.get().section,2);assert.deepEqual(s.snapshot('reader','demo').lines,[]);
  }finally{s.close();}
});
test('pause and German mode preserve a failed queue and permit retry; stop still wins',()=>{
  const s=new Store(':memory:');try{
    const {streamId}=start(s);
    s.pipelineJournal(streamId,s.get().sectionId).create({sequence:1,status:'queued',pcm:Buffer.alloc(640)});
    s.finishStream(streamId,{pipeline:'transcribe',reason:'error',queued:1},'Verarbeitungsrückstau.');
    const notice=s.get().notice;
    for(const type of ['pause','german']){
      s.action('director','d',action(s,type));assert.equal(s.get().transport,'error');assert.equal(s.get().notice,notice);
    }
    const retry=s.action('director','d',action(s,'retry'));assert.ok(retry.streamId);assert.equal(s.get().transport,'draining');
    s.action('director','d',action(s,'stop'));assert.equal(s.get().mode,'stopped');assert.equal(s.get().transport,'idle');
  }finally{s.close();}
});

test('restart restores a failed queue hidden by Pause in an older version',()=>{
  const folder=mkdtempSync(join(tmpdir(),'pilot-hidden-queue-'));const path=join(folder,'test.sqlite');let s=new Store(path);
  try{
    const {streamId}=start(s);
    s.pipelineJournal(streamId,s.get().sectionId).create({sequence:1,status:'queued',pcm:Buffer.alloc(640)});
    s.finishStream(streamId,{pipeline:'transcribe',reason:'error',queued:1},'Verarbeitungsrückstau.');
    const state=s.get();state.transport='idle';state.notice='Pause';s.save(state);s.close();s=new Store(path);
    assert.equal(s.get().transport,'error');assert.match(s.get().notice,/erneut verarbeiten/);
    assert.ok(s.action('director','d',action(s,'retry')).streamId);
  }finally{s.close();rmSync(folder,{recursive:true,force:true});}
});

test('held state and corrections survive process restart; sending lease does not',()=>{
  const folder=mkdtempSync(join(tmpdir(),'pilot-store-'));const path=join(folder,'test.sqlite');let s=new Store(path);
  try{
    const {streamId}=start(s);s.append(streamId,'Wrong.');const line=s.get().lines[0];
    s.action('moderator','m',action(s,'correct',{expectedVersion:1,de:'Right.',reason:'Negation restored.'}),line.id);
    s.action('moderator','m',action(s,'hold',{expectedVersion:2}),line.id);s.close();s=new Store(path);
    assert.equal(s.get().streamId,null);assert.equal(s.get().transport,'error');assert.equal(s.get().mode,'pause');assert.deepEqual(s.snapshot('reader','demo').lines,[]);assert.equal(s.get().lines[0].status,'held');
    s.action('moderator','m',action(s,'release',{expectedVersion:3}),line.id);assert.equal(s.get().lines[0].de,'Right.');
  }finally{s.close();rmSync(folder,{recursive:true,force:true});}
});
test('failed persistence rolls back the edit and its action receipt',()=>{
  const s=new Store(':memory:');try{
    const {streamId}=start(s);s.append(streamId,'Original.');const line=s.get().lines[0];const before=s.get();const save=s.save.bind(s);s.save=()=>{throw new Error('Disk unavailable');};
    const a=action(s,'hold',{expectedVersion:1});assert.throws(()=>s.action('moderator','m',a,line.id));assert.deepEqual(s.get(),before);
    s.save=save;assert.equal(s.action('moderator','m',a,line.id).duplicate,undefined);
  }finally{s.close();}
});
test('late machine output never overwrites a moderated line',()=>{
  const s=new Store(':memory:');try{
    const {streamId}=start(s);s.append(streamId,'Wrong.');const line=s.get().lines[0];s.action('moderator','m',action(s,'correct',{expectedVersion:1,de:'Right.',reason:'Reviewed'}),line.id);s.append(streamId,'New machine sentence.');
    assert.equal(s.get().lines[0].de,'Right.');assert.equal(s.get().lines[0].version,2);assert.equal(s.get().lines.length,2);
  }finally{s.close();}
});
test('a second database owner is rejected without disturbing the live stream',()=>{
  const folder=mkdtempSync(join(tmpdir(),'pilot-owner-'));const path=join(folder,'test.sqlite');const s=new Store(path);
  try{const {streamId}=start(s);assert.throws(()=>new Store(path),/locked/);assert.equal(s.get().streamId,streamId);assert.equal(s.get().mode,'live');}
  finally{s.close();rmSync(folder,{recursive:true,force:true});}
});
