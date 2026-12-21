import WebSocket from 'ws';
import {readFileSync} from 'node:fs';

export function instruction(glossary){
  if(!glossary||typeof glossary.version!=='string'||!Array.isArray(glossary.entries)||glossary.entries.length>25)throw new Error('Glossarformat ungültig (höchstens 25 Einträge).');
  if(glossary.entries.length&&!(typeof glossary.approvedBy==='string'&&glossary.approvedBy.trim()))throw new Error('Glossar benötigt eine fachliche Freigabe.');
  for(const entry of glossary.entries)if(typeof entry.ar!=='string'||typeof entry.de!=='string'||!entry.ar.trim()||!entry.de.trim()||entry.ar.length>200||entry.de.length>200)throw new Error('Glossareintrag ungültig.');
  return 'Übersetze arabischen Unterricht sinngenau ins Deutsche. Erhalte Verneinungen, Bedingungen, Ausnahmen, Zahlen und Zuschreibungen. Ergänze keine Quellen oder ungesprochenen Zitatteile.\nFreigegebenes Glossar '+glossary.version+':\n'+glossary.entries.map(e=>`${e.ar} = ${e.de}`).join('\n');
}

// Agent 1 only. Agent 2 may propose reviews later, never publish directly.
// Agent 3 may search local Shamela later. No tools or source replacements here.
export class GeminiStream {
  constructor({onReady,onText,onError,onUsage,onDrain,onDiagnostics=()=>{},WebSocketImpl=WebSocket}) {
    this.output='';this.input='';this.closed=false;this.draining=false;
    this.callbacks={onReady,onText,onError,onUsage,onDrain,onDiagnostics};
    this.stats={audioBytes:0,audioFrames:0,lastAudioAt:null,lastSignalAt:null,inputCharacters:0,outputCharacters:0,lastInputAt:null,lastOutputAt:null,inputFlushAt:null,drainStartedAt:null,drainDeadlineAt:null,closedAt:null,reason:null};
    this.lastNotification=0;this.lastActivity=0;
    const key=process.env.GEMINI_API_KEY;
    if(!key)throw new Error('Gemini-Zugang fehlt.');
    const systemInstruction=instruction(JSON.parse(readFileSync(process.env.GLOSSARY_FILE||new URL('./glossary.json',import.meta.url),'utf8')));
    this.ws=new WebSocketImpl('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key='+encodeURIComponent(key));
    this.timeout=setTimeout(()=>this.fail('Gemini bestätigt den Start nicht.'),15000);
    this.ws.on('open',()=>this.ws.send(JSON.stringify({setup:{
      model:'models/'+(process.env.GEMINI_MODEL||'gemini-4-live-translate'),
      systemInstruction:{parts:[{text:systemInstruction}]},
      inputAudioTranscription:{},outputAudioTranscription:{},
      generationConfig:{responseModalities:['AUDIO'],translationConfig:{targetLanguageCode:'de',echoTargetLanguage:false},speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'Kore'}}}}
    }})));
    this.ws.on('message',raw=>{
      if(this.closed)return;
      try {
        const m=JSON.parse(raw.toString());
        if(m.error)return this.fail('Gemini hat die Anfrage abgelehnt. Projekt und Modell prüfen.');
        if(m.setupComplete){clearTimeout(this.timeout);this.ready=true;onReady();}
        if(m.goAway)return this.fail('Gemini kündigt das Verbindungsende an. Neuer Abschnitt erforderlich.');
        if(m.usageMetadata)onUsage(m.usageMetadata);
        const c=m.serverContent;
        // Generated audio is not played, but it indicates that output is still arriving.
        if(c?.modelTurn?.parts?.some(p=>p.inlineData?.data))this.activity();
        if(c?.inputTranscription?.text)this.accept(c.inputTranscription.text,'ar');
        if(c?.outputTranscription?.text)this.accept(c.outputTranscription.text,'de');
        // Generated audio is deliberately discarded. turnComplete is not a sentence boundary.
      }catch{this.fail('Ungültige Antwort vom Übersetzungsdienst.');}
    });
    this.ws.on('error',()=>this.fail('Übersetzungsdienst nicht erreichbar.'));
    this.ws.on('close',()=>{if(!this.closed)this.fail('Übersetzung unterbrochen. Bitte neu starten.');});
  }
  accept(fragment,source){
    if(this.closed)return;
    this.activity();
    const key=source==='ar'?'input':'output';this[key]+=fragment;
    this.stats[`${key}Characters`]+=fragment.length;
    this.stats[source==='ar'?'lastInputAt':'lastOutputAt']=new Date().toISOString();
    // Conservative sentence segmentation. Validate fragment semantics with a real test clip.
    let match;
    while((match=this[key].match(/^([\s\S]*?[.!?؟。]["'“”’»›)]*(?:\s|$))/u))){
      this.callbacks.onText(match[1].trim(),source);this[key]=this[key].slice(match[1].length);
    }
    while(this[key].length>650){const end=this[key].lastIndexOf(' ',650);const n=end>0?end:650;this.callbacks.onText(this[key].slice(0,n),source);this[key]=this[key].slice(n);}
    // Persist pending text after every transcription update, not just at sentence boundaries.
    this.notify(true);
  }
  send(bytes){
    if(!this.ready||this.closed||this.draining)return;
    if(this.ws.bufferedAmount>32000)return this.fail('Audio-Rückstau. Übertragung angehalten.');
    this.ws.send(JSON.stringify({realtimeInput:{audio:{data:bytes.toString('base64'),mimeType:'audio/pcm;rate=16000'}}}));
    this.stats.audioBytes+=bytes.length;this.stats.audioFrames++;
    this.stats.lastAudioAt=new Date().toISOString();
    let energy=0;for(let i=0;i<bytes.length;i+=2)energy+=(bytes.readInt16LE(i)/32768)**2;
    if(Math.sqrt(energy/(bytes.length/2))>.01)this.stats.lastSignalAt=this.stats.lastAudioAt;
    this.notify();
  }
  confirmInputFlush(){this.stats.inputFlushAt=new Date().toISOString();this.notify(true);}
  diagnostics(){return {...this.stats,audioSeconds:this.stats.audioBytes/32000,pendingInput:this.input,pendingOutput:this.output,observedAt:new Date().toISOString()};}
  notify(force=false){if(force||Date.now()-this.lastNotification>=1000){this.lastNotification=Date.now();this.callbacks.onDiagnostics(this.diagnostics());}}
  activity(){this.lastActivity=Date.now();if(this.draining)this.scheduleDrain();}
  scheduleDrain(){
    clearTimeout(this.quietTimer);
    const earliest=Math.max(this.drainStart+15000,this.lastActivity+5000);
    this.quietTimer=setTimeout(()=>this.finishDrain('quiet'),Math.max(0,earliest-Date.now()));
  }
  drain(){
    if(this.closed||this.draining)return;
    this.draining=true;
    this.drainStart=Date.now();this.lastActivity=this.drainStart;
    this.stats.drainStartedAt=new Date(this.drainStart).toISOString();
    this.stats.drainDeadlineAt=new Date(this.drainStart+45000).toISOString();
    if(this.ready)this.ws.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}));
    // Minimum 15s after audioStreamEnd, then 5s without output; bounded at 45s.
    // Quiet is a local heuristic, never proof that every spoken word was translated.
    this.drainTimer=setTimeout(()=>this.finishDrain('timeout'),45000);
    this.scheduleDrain();this.notify(true);
  }
  finishDrain(reason){if(this.closed)return;this.stats.reason=reason;this.close();this.callbacks.onDrain(this.diagnostics());}
  fail(message){if(this.closed)return;this.stats.reason='error';this.close();this.callbacks.onError(message);}
  close(){if(this.closed)return;this.closed=true;this.stats.closedAt=new Date().toISOString();clearTimeout(this.timeout);clearTimeout(this.drainTimer);clearTimeout(this.quietTimer);this.ws.close();}
}
