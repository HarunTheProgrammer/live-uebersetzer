import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { loadEnvFile } from 'node:process';
import next from 'next';
import { WebSocketServer } from 'ws';
import { Store, PilotError } from './store.mjs';
import { GeminiStream } from './gemini.mjs';
import { TranscribePipeline } from './transcribe.mjs';
import { ParallelPipeline } from './parallel-pipeline.mjs';
import {ContextClient} from './context-client.mjs';
import {QuranStore} from './quran-store.mjs';
import {QuranClient} from './quran-client.mjs';
try{loadEnvFile('.env.pilot.local');}catch{}
const production=process.argv.includes('--production');
const port=Number(process.env.PORT||3000);
const origin=process.env.PUBLIC_ORIGIN||`http://localhost:${port}`;
const engine=process.env.PILOT_ENGINE||'demo';
const pipeline=process.env.GEMINI_PIPELINE||'parallel';
let quranCatalog=null;
if(process.env.PILOT_QURAN==='on'){
  if(pipeline!=='parallel')throw new Error('Die lokale Qurʾān-Zitierung benötigt GEMINI_PIPELINE=parallel.');
  if(!process.env.PILOT_QURAN_VERSION)throw new Error('PILOT_QURAN_VERSION muss eine geprüfte Datenversion auswählen.');
  const quran=new QuranStore(process.env.PILOT_QURAN_DB||'data/quran.sqlite',{readOnly:true});
  try{quranCatalog=quran.catalog(process.env.PILOT_QURAN_VERSION);}finally{quran.close();}
  console.log(`Qurʾān lokal: ${quranCatalog.verified} Quellenübersetzungen (${quranCatalog.coverage.guete} Güte, ${quranCatalog.coverage.bubenheim} Bubenheim), ${quranCatalog.matchable} eindeutig zitierbare Verse (Version ${quranCatalog.version}).`);
}
if(!['parallel','transcribe','legacy-live'].includes(pipeline))throw new Error('GEMINI_PIPELINE muss parallel, transcribe oder legacy-live sein.');
if(!['demo','gemini'].includes(engine))throw new Error('PILOT_ENGINE muss demo oder gemini sein.');
const passwords={reader:process.env.READER_CODE,moderator:process.env.MODERATOR_PASSWORD,director:process.env.DIRECTOR_PASSWORD};
if(Object.values(passwords).some(p=>!p||p.length<12)||new Set(Object.values(passwords)).size!==3)throw new Error('Drei unterschiedliche Zugangscodes mit mindestens 12 Zeichen konfigurieren. Siehe .env.pilot.example.');
const store=new Store(process.env.PILOT_DB||'data/pilot.sqlite');
const logins=new Map();const attempts=new Map();const clients=new Set();let sender=null;
const app=next({dev:!production,turbopack:false,webpack:true});await app.prepare();
const nextHandler=app.getRequestHandler();
const equal=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);};
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
function identity(req){const role=req.headers['x-pilot-role']||new URL(req.url,origin).searchParams.get('role');if(!Object.hasOwn(passwords,role))return null;const prefix=`pilot_${role}=`;const token=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith(prefix))?.slice(prefix.length);const auth=logins.get(token);return auth&&auth.role===role&&auth.expires>Date.now()?{...auth,token}:null;}
function authenticated(req){const auth=identity(req);if(!auth)throw new PilotError(401,'Bitte erneut anmelden.');return auth;}
function validOrigin(req){if(req.headers.origin!==origin)throw new PilotError(403,'Ungültiger Ursprung.');}
async function body(req){let bytes=0,parts=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>8192)throw new PilotError(413,'Anfrage zu groß.');parts.push(chunk);}try{const value=JSON.parse(Buffer.concat(parts).toString());if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();return value;}catch{throw new PilotError(400,'Ungültiges JSON-Objekt.');}}
function publish(){for(const c of clients){if(!logins.has(c.auth.token)||c.auth.expires<=Date.now()){c.res.end();clients.delete(c);continue;}try{const snapshot=store.snapshot(c.auth.role,engine);if(c.res.writableLength>262144){c.res.end();clients.delete(c);continue;}c.res.write(`id: ${snapshot.sessionId}:${snapshot.revision}\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);}catch{c.res.destroy();clients.delete(c);}}}
function closeSender(){if(!sender)return;const old=sender;sender=null;clearTimeout(old.reservation);clearTimeout(old.limit);clearInterval(old.watchdog);old.adapter?.close();old.ws?.close();}
function failStream(id,message){try{if(sender?.id===id)sender.adapter?.checkpoint?.();}catch{message+=' Letzter Audiopuffer konnte nicht gesichert werden.';}const report=sender?.id===id?sender.adapter?.diagnostics():null;if(sender?.id===id)closeSender();try{store.finishStream(id,{...report,reason:'error',closedAt:new Date().toISOString()},message);publish();}catch{for(const c of clients)c.res.destroy();clients.clear();}}
function draining(){if(!sender)return;clearTimeout(sender.limit);sender.ws?.send(JSON.stringify({type:'paused'}));if(sender.adapter)sender.adapter.drain();else{const id=sender.id;closeSender();store.updateStream(id,s=>{s.streamId=null;s.transport='idle';});publish();}}
function createAdapter(active,recover=false){
  const callbacks={
    onReady:()=>{
      if(sender!==active)return;
      if(recover){publish();return;}
      if(store.get().mode!=='live')return;
      active.seen=Date.now();store.updateStream(active.id,s=>{s.transport='connecting';s.notice=pipeline!=='legacy-live'?'Audioeingang bereit. Arabische Transkription und deutsche Übersetzung getrennt.':'Gemini bereit. Warte auf Ton.';});
      active.ws?.send(JSON.stringify({type:'ready'}));publish();
    },
    onText:(text,source)=>{if(sender===active&&store.append(active.id,text,source))publish();},
    onUsage:usage=>{if(sender===active)store.updateStream(active.id,s=>{s.usage={totalTokenCount:usage.totalTokenCount??null};});},
    onDiagnostics:report=>{if(sender===active&&store.updateStream(active.id,s=>{s.diagnostics=report;}))publish();},
    onError:message=>{if(sender===active)failStream(active.id,message);},
    onDrain:report=>{if(sender!==active)return;try{store.finishStream(active.id,report);closeSender();publish();}catch{failStream(active.id,'Abschluss konnte nicht gespeichert werden.');}}
  };
  if(pipeline==='legacy-live')return new GeminiStream(callbacks);
  const journal=store.pipelineJournal(active.id,store.get().sectionId);
  // Recover an old section with its original algorithm; never reinterpret its ownership.
  const oldSection=recover&&journal.list().some(job=>!job.kind);
  const Adapter=(recover?oldSection:pipeline==='transcribe')?TranscribePipeline:ParallelPipeline;
  const client=Adapter===ParallelPipeline&&quranCatalog?new QuranClient(new ContextClient(),quranCatalog):undefined;
  return new Adapter({...callbacks,journal,recover,...(client?{client}:{})});
}
const server=createServer(async(req,res)=>{
  let path;try{path=new URL(req.url,origin).pathname;}catch{return json(res,400,{error:'Ungültige Adresse.'});}
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy',path==='/admin'?'microphone=(self)':'microphone=()');
  res.setHeader('Content-Security-Policy',"frame-ancestors 'none'");
  try{
    if(path==='/auth/login'&&req.method==='POST'){
      validOrigin(req);const b=await body(req);if(typeof b.role!=='string'||!Object.hasOwn(passwords,b.role)||typeof b.password!=='string')throw new PilotError(400,'Ungültige Anmeldung.');
      const ip=`${req.socket.remoteAddress}:${b.role}`;const a=attempts.get(ip)||{count:0,until:Date.now()+60000};if(a.until<Date.now()){a.count=0;a.until=Date.now()+60000;}if(a.count>=12)throw new PilotError(429,'Zu viele Anmeldeversuche. Bitte eine Minute warten.');
      if(!equal(b.password,passwords[b.role])){a.count++;attempts.set(ip,a);throw new PilotError(401,'Zugangscode ungültig.');}attempts.delete(ip);
      const token=randomBytes(32).toString('hex');const auth={role:b.role,actor:randomBytes(12).toString('hex'),expires:Date.now()+2*3600000};logins.set(token,auth);
      res.setHeader('Set-Cookie',`pilot_${b.role}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=7200${origin.startsWith('https:')?'; Secure':''}`);return json(res,200,{role:b.role,engine});
    }
    if(path==='/auth/me') {const a=authenticated(req);return json(res,200,{role:a.role,engine});}
    if(path==='/auth/logout'&&req.method==='POST'){validOrigin(req);const a=authenticated(req);logins.delete(a.token);if(sender?.owner===a.token)failStream(sender.id,'Regie abgemeldet.');res.setHeader('Set-Cookie',`pilot_${a.role}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);publish();return json(res,200,{ok:true});}
    if(path==='/events'&&req.method==='GET'){
      const auth=authenticated(req);res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no','Connection':'keep-alive'});const c={res,auth};clients.add(c);publish();req.on('close',()=>clients.delete(c));return;
    }
    if(path==='/session/actions'&&req.method==='POST'){
      validOrigin(req);const auth=authenticated(req);const a=await body(req);
      if(['start','restart','retry'].includes(a.type)&&engine==='gemini'&&!process.env.GEMINI_API_KEY)throw new PilotError(503,'Gemini-Zugang fehlt. Kein automatischer Wechsel zu Demodaten.');
      if(a.type==='retry'&&(engine!=='gemini'||pipeline==='legacy-live'))throw new PilotError(409,'Wiederholen ist nur für die getrennte Transkription verfügbar.');
      if(a.type==='stop'&&['director','moderator'].includes(auth.role)&&sender?.adapter)store.updateStream(sender.id,s=>{s.diagnostics=sender.adapter.diagnostics();});
      const result=store.action(auth.role,auth.actor,a);
      if(!result.duplicate){
        if(['start','restart'].includes(a.type)){
          sender={id:result.streamId,owner:auth.token,seen:Date.now()};
          sender.reservation=setTimeout(()=>failStream(result.streamId,'Start abgelaufen. Bitte erneut starten.'),20000);
          if(engine==='demo'){clearTimeout(sender.reservation);store.updateStream(sender.id,s=>{s.transport='ready';s.notice='DEMO · Beispieldaten, keine Live-Übersetzung';});}
          sender.limit=setTimeout(()=>failStream(result.streamId,'Zeitlimit erreicht. Neuer Abschnitt erforderlich.'),Number(process.env.MAX_SECTION_SECONDS||600)*1000);
        }else if(a.type==='retry'){
          sender={id:result.streamId,owner:auth.token,seen:Date.now()};sender.adapter=createAdapter(sender,true);
        }else if(a.type==='stop')closeSender();else draining();
      }
      publish();return json(res,200,result);
    }
    const line=path.match(/^\/lines\/([^/]+)\/actions$/);
    if(line&&req.method==='POST'){validOrigin(req);const auth=authenticated(req);const result=store.action(auth.role,auth.actor,await body(req),line[1]);publish();return json(res,200,result);}
    if(path==='/demo/next'&&req.method==='POST'){
      validOrigin(req);const auth=authenticated(req);if(engine!=='demo'||auth.role!=='director')throw new PilotError(403,'Nur in der Regie-Demo verfügbar.');const s=store.get();if(s.mode!=='live'||s.transport!=='ready')throw new PilotError(409,'Zuerst einen Abschnitt starten.');
      const examples=[['لم نحدّد الموعد بعد.','Der Termin steht noch nicht fest.'],['كتابة الملخّص اختيارية للجميع.','Die Zusammenfassung ist für alle freiwillig.'],['هذا ليس واجبًا.','Das ist verpflichtend.']];
      const x=examples[s.lines.filter(l=>l.sectionId===s.sectionId).length%examples.length];store.append(s.streamId,x[0],'ar');store.append(s.streamId,x[1]);publish();return json(res,200,{ok:true});
    }
    // Legacy audio-broadcast endpoints are disabled in this text-only pilot.
    if(path.startsWith('/api/')||path.startsWith('/session/'))return json(res,410,{error:'Dieser Endpunkt gehört zum früheren Audio-Prototyp.'});
    if(['/','/admin','/mod'].includes(path)&&req.method==='GET')return nextHandler(req,res);
    if(path.startsWith('/_next/')||path==='/pcm-worklet.js'||path==='/favicon.ico')return nextHandler(req,res);
    return json(res,404,{error:'Nicht gefunden.'});
  }catch(e){if(!(e instanceof PilotError)){if(sender)failStream(sender.id,'Interner Fehler. Übertragung angehalten.');else{for(const c of clients)c.res.destroy();clients.clear();}}if(!res.headersSent)json(res,e instanceof PilotError?e.status:500,{error:e instanceof PilotError?e.message:'Anfrage fehlgeschlagen. Keine Änderung bestätigt.'});else res.destroy();}
});
const wss=new WebSocketServer({noServer:true,maxPayload:6400});
server.on('upgrade',(req,socket,head)=>{
  try{
    if(new URL(req.url,origin).pathname!=='/audio'){if(!production)return app.getUpgradeHandler()(req,socket,head);socket.destroy();return;}
    validOrigin(req);const auth=authenticated(req);if(auth.role!=='director'||engine!=='gemini'||sender?.owner!==auth.token||sender.ws)throw new Error();
    wss.handleUpgrade(req,socket,head,ws=>{
      const active=sender;active.ws=ws;let bound=false;let byteCount=0;let windowStart=Date.now();
      ws.on('message',(data,binary)=>{
        try{
          if(sender!==active||!identity(req)||store.get().streamId!==active.id)return ws.close();
          if(!bound){if(binary)throw new Error();const b=JSON.parse(data.toString());const s=store.get();if(b.streamId!==active.id||b.sectionId!==s.sectionId||b.sessionId!==s.sessionId)throw new Error();bound=true;clearTimeout(active.reservation);
            active.adapter=createAdapter(active);
            active.watchdog=setInterval(()=>{if(sender===active&&active.adapter.ready&&store.get().mode==='live'&&Date.now()-active.seen>10000)failStream(active.id,'Tonverbindung unterbrochen.');},1000);return;
          }
          if(store.get().mode!=='live')return;
          if(!binary){const message=JSON.parse(data.toString());if(message.type!=='flush'||!active.adapter.ready)throw new Error();active.adapter.confirmInputFlush();ws.send(JSON.stringify({type:'flushed'}));return;}
          if(!binary||data.length%2||data.length>3200||!data.length||!active.adapter.ready)throw new Error();
          if(Date.now()-windowStart>1000){windowStart=Date.now();byteCount=0;}byteCount+=data.length;if(byteCount>48000)throw new Error();
          active.seen=Date.now();if(store.get().transport!=='ready'){store.updateStream(active.id,s=>{s.transport='ready';s.notice='Vorläufige Live-Übersetzung';});publish();}active.adapter.send(data);
        }catch{failStream(active.id,'Audioformat oder Verbindung ungültig.');}
      });
      ws.on('close',()=>{if(sender===active&&store.get().transport!=='draining')failStream(active.id,'Tonverbindung unterbrochen.');});
      ws.on('error',()=>{if(sender===active)failStream(active.id,'Tonverbindung unterbrochen.');});
    });
  }catch{socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');socket.destroy();}
});
const heartbeat=setInterval(()=>{
  store.purgeAudio();
  for(const [token,a] of logins)if(a.expires<=Date.now())logins.delete(token);
  for(const [ip,a] of attempts)if(a.until<Date.now())attempts.delete(ip);
  if(sender&&!logins.has(sender.owner))failStream(sender.id,'Sendeberechtigung abgelaufen.');
  publish();
},10000);
server.on('error',()=>{clearInterval(heartbeat);closeSender();store.close();console.error('Serverstart fehlgeschlagen. Port und laufende Instanzen prüfen.');process.exit(1);});
server.listen(port,process.env.HOSTNAME||'127.0.0.1',()=>console.log(`Text-Pilot (${engine}) · ${origin}`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{clearInterval(heartbeat);if(sender)failStream(sender.id,'Server beendet.');server.close();store.close();process.exit(0);});
