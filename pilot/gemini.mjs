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
  constructor({onReady,onText,onError,onUsage,onDrain,WebSocketImpl=WebSocket}) {
    this.output='';this.input='';this.closed=false;this.draining=false;
    this.callbacks={onReady,onText,onError,onUsage,onDrain};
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
      try {
        const m=JSON.parse(raw.toString());
        if(m.error)return this.fail('Gemini hat die Anfrage abgelehnt. Projekt und Modell prüfen.');
        if(m.setupComplete){clearTimeout(this.timeout);this.ready=true;onReady();}
        if(m.goAway)return this.fail('Gemini kündigt das Verbindungsende an. Neuer Abschnitt erforderlich.');
        if(m.usageMetadata)onUsage(m.usageMetadata);
        const c=m.serverContent;
        if(c?.inputTranscription?.text)this.accept(c.inputTranscription.text,'ar');
        if(c?.outputTranscription?.text)this.accept(c.outputTranscription.text,'de');
        // Generated audio is deliberately discarded. turnComplete is not a sentence boundary.
      }catch{this.fail('Ungültige Antwort vom Übersetzungsdienst.');}
    });
    this.ws.on('error',()=>this.fail('Übersetzungsdienst nicht erreichbar.'));
    this.ws.on('close',()=>{if(!this.closed)this.fail('Übersetzung unterbrochen. Bitte neu starten.');});
  }
  accept(fragment,source){
    const key=source==='ar'?'input':'output';this[key]+=fragment;
    // Conservative sentence segmentation. Validate fragment semantics with a real test clip.
    let match;
    while((match=this[key].match(/^([\s\S]*?[.!?؟。](?:\s|$))/u))){
      this.callbacks.onText(match[1].trim(),source);this[key]=this[key].slice(match[1].length);
    }
    if(this[key].length>650){const end=this[key].lastIndexOf(' ',650);const n=end>0?end:650;this.callbacks.onText(this[key].slice(0,n),source);this[key]=this[key].slice(n);}
  }
  send(bytes){
    if(!this.ready||this.closed||this.draining)return;
    if(this.ws.bufferedAmount>32000)return this.fail('Audio-Rückstau. Übertragung angehalten.');
    this.ws.send(JSON.stringify({realtimeInput:{audio:{data:bytes.toString('base64'),mimeType:'audio/pcm;rate=16000'}}}));
  }
  drain(){
    if(this.closed||this.draining)return;
    this.draining=true;
    if(this.ready)this.ws.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}));
    this.drainTimer=setTimeout(()=>{
      const incomplete=!!(this.output.trim()||this.input.trim());
      this.close();this.callbacks.onDrain(incomplete);
    },5000);
  }
  fail(message){if(this.closed)return;this.close();this.callbacks.onError(message);}
  close(){this.closed=true;clearTimeout(this.timeout);clearTimeout(this.drainTimer);this.ws.close();}
}
