// Real HTTP/SSE contract tests against an isolated production instance. No Google calls.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
const folder=mkdtempSync(join(tmpdir(),'pilot-http-'));
const port=process.env.TEST_PORT||'3012';const origin=`http://localhost:${port}`;
const codes={reader:'test-reader-code-123',moderator:'test-moderator-code-123',director:'test-director-code-123'};
const controllers=[];let child;let snapshot;
async function boot(){
  child=spawn(process.execPath,['pilot/server.mjs','--production'],{windowsHide:true,env:{...process.env,PORT:port,HOSTNAME:'127.0.0.1',PUBLIC_ORIGIN:origin,PILOT_ENGINE:'demo',PILOT_DB:join(folder,'test.sqlite'),READER_CODE:codes.reader,MODERATOR_PASSWORD:codes.moderator,DIRECTOR_PASSWORD:codes.director}});
  let output='';child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});
  await new Promise((resolve,reject)=>{const tick=setInterval(()=>{if(output.includes('Text-Pilot')){clearInterval(tick);clearTimeout(timeout);resolve();}else if(child.exitCode!==null){clearInterval(tick);clearTimeout(timeout);reject(new Error(output));}},50);const timeout=setTimeout(()=>{clearInterval(tick);reject(new Error('Server did not start: '+output));},20000);});
}
async function stop(){if(child&&child.exitCode===null){child.kill();await once(child,'exit');}}
async function request(path,role,cookie,data,expected=200,customOrigin=origin){
  const res=await fetch(origin+path,{method:data===undefined?'GET':'POST',headers:{Origin:customOrigin,'X-Pilot-Role':role||'',Cookie:cookie||'','Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
  assert.equal(res.status,expected,`${path}: ${await (expected===res.status?Promise.resolve(''):res.clone().text())}`);return res;
}
async function login(role){const res=await request('/auth/login',role,'',{role,password:codes[role]});return res.headers.get('set-cookie').split(';')[0];}
async function events(role,cookie){
  const controller=new AbortController();controllers.push(controller);
  const res=await fetch(`${origin}/events?role=${role}`,{headers:{Cookie:cookie},signal:controller.signal});assert.equal(res.status,200);
  const reader=res.body.getReader();let buffer='';
  return {close:()=>controller.abort(),next:async(predicate=()=>true)=>{
    const deadline=setTimeout(()=>controller.abort(),5000);
    try{while(true){let end=buffer.indexOf('\n\n');if(end<0){const {value,done}=await reader.read();if(done)throw new Error('SSE ended');buffer+=new TextDecoder().decode(value);continue;}const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);const data=frame.split('\n').find(x=>x.startsWith('data: '));if(data){const s=JSON.parse(data.slice(6));if(predicate(s))return s;}}}finally{clearTimeout(deadline);}
  }};
}
const command=(type,extra={})=>({type,actionId:randomUUID(),sessionId:snapshot.sessionId,sectionId:snapshot.sectionId,...extra});
try{
  await boot();await request('/auth/me','reader','',undefined,401);
  const director=await login('director'),moderator=await login('moderator'),reader=await login('reader');
  const adminPage=await fetch(origin+'/admin'),readerPage=await fetch(origin+'/');assert.equal(adminPage.headers.get('permissions-policy'),'microphone=(self)');assert.equal(readerPage.headers.get('permissions-policy'),'microphone=()');
  const adminEvents=await events('director',director);snapshot=await adminEvents.next();adminEvents.close();
  await request('/session/actions','reader',reader,command('start'),403);
  await request('/session/actions','director',director,command('start'),403,'https://different.example');
  const start=command('start');await request('/session/actions','director',director,start);await request('/session/actions','director',director,start);
  await request('/auth/login','reader','',null,400);await request('/auth/login','reader','',{role:{toString:1},password:'invalid'},400);
  await request('/demo/next','director',director,{});
  let feed=await events('reader',reader);snapshot=await feed.next();feed.close();assert.equal(snapshot.lines.length,1);assert.equal(snapshot.section,1);assert.equal(snapshot.arabic,undefined);
  const line=snapshot.lines[0];await request(`/lines/${line.id}/actions`,'director',director,command('hold',{expectedVersion:1}),403);
  const hold=command('hold',{expectedVersion:1});await request(`/lines/${line.id}/actions`,'moderator',moderator,hold);const duplicate=await request(`/lines/${line.id}/actions`,'moderator',moderator,hold);assert.equal((await duplicate.json()).duplicate,true);
  feed=await events('reader',reader);snapshot=await feed.next();feed.close();assert.equal(snapshot.lines[0].de,'Wird geprüft');assert.ok(!JSON.stringify(snapshot).includes(line.de));
  await request(`/lines/${line.id}/actions`,'moderator',moderator,command('correct',{expectedVersion:1,de:'Der Termin steht fest.',reason:'Test'}),409);
  await request(`/lines/${line.id}/actions`,'moderator',moderator,command('correct',{expectedVersion:2,de:'Ein korrigierter Beispielsatz.',reason:'Test der Berichtigung'}));
  feed=await events('reader',reader);snapshot=await feed.next();feed.close();assert.equal(snapshot.lines[0].de,'Ein korrigierter Beispielsatz.');assert.equal(snapshot.lines[0].version,3);assert.equal(snapshot.lines[0].history,undefined);
  // 50 simultaneous readers receive the same committed stop. This is a local fan-out check,
  // not a real-device or Internet load certification.
  const viewers=await Promise.all(Array.from({length:50},()=>events('reader',reader)));await Promise.all(viewers.map(v=>v.next()));
  await request('/session/actions','moderator',moderator,command('stop'));
  const stopped=await Promise.all(viewers.map(v=>v.next(s=>s.mode==='stopped')));for(const s of stopped)assert.deepEqual(s.lines,[]);viewers.forEach(v=>v.close());
  await request('/session/actions','director',director,command('pause'),409);await request('/session/actions','director',director,command('start'),409);await request('/demo/next','director',director,{},409);
  await request('/api/token','reader',reader,{},410);await request('/session/old/watch','reader',reader,undefined,410);
  await stop();await boot();await request('/auth/me','reader',reader,undefined,401);const freshReader=await login('reader');feed=await events('reader',freshReader);snapshot=await feed.next();feed.close();assert.equal(snapshot.mode,'stopped');assert.deepEqual(snapshot.lines,[]);
  const freshDirector=await login('director');await request('/session/actions','director',freshDirector,command('restart'));await request('/demo/next','director',freshDirector,{});feed=await events('reader',freshReader);snapshot=await feed.next();feed.close();assert.equal(snapshot.section,2);assert.equal(snapshot.lines.length,1);
  await request('/auth/logout','director',freshDirector,{});feed=await events('reader',freshReader);snapshot=await feed.next();feed.close();assert.equal(snapshot.transport,'error');assert.deepEqual(snapshot.lines,[]);
  console.log('PASS: role/origin checks, moderation conflicts, reconnect, 50 SSE readers, stop, persistence, logout, legacy routes.');
}finally{controllers.forEach(c=>c.abort());await stop();rmSync(folder,{recursive:true,force:true});}
