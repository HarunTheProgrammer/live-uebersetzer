import {amplifyPcm} from './pilot-pcm';
export type Binding = {sessionId:string;sectionId:string;streamId:string};
export class PilotAudio {
  private stream?: MediaStream;
  private context?: AudioContext;
  private socket?: WebSocket;
  private node?: AudioWorkletNode;
  private sending = false;
  private closing = false;
  private pausing = false;
  private readyTimer?: ReturnType<typeof setTimeout>;
  private flushResult?: (confirmed:boolean)=>void;
  private replaying=false;
  async prepare(deviceId:string, channel:number, level:(value:number)=>void, ended:()=>void, sample?:(bytes:ArrayBuffer)=>void, gainDb=0) {
    if(!navigator.mediaDevices?.getUserMedia) throw new Error('Mikrofon benötigt HTTPS oder localhost.');
    try {
      this.stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{
        ...(deviceId?{deviceId:{exact:deviceId}}:{}), channelCount:{ideal:2},
        echoCancellation:false,noiseSuppression:false,autoGainControl:false,
      }});
      if(this.closing)throw new Error('Audioeingang wurde geschlossen.');
      const track=this.stream.getAudioTracks()[0]; const settings=track.getSettings();
      if(channel>0&&(!settings.channelCount||settings.channelCount<=channel))throw new Error('Der ausgewählte Kanal ist auf diesem Gerät nicht verfügbar.');
      track.onended=()=>{if(!this.closing){this.close();ended();}};
      this.context=new AudioContext({sampleRate:16000});
      if(this.context.sampleRate!==16000)throw new Error('Dieser Browser unterstützt den benötigten 16-kHz-Audiokontext nicht.');
      await this.context.audioWorklet.addModule('/pcm-worklet.js');
      const source=this.context.createMediaStreamSource(this.stream);
      const splitter=this.context.createChannelSplitter(Math.max(2,settings.channelCount||1));
      this.node=new AudioWorkletNode(this.context,'pcm-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      const silent=this.context.createGain();silent.gain.value=0;
      source.connect(splitter);splitter.connect(this.node,channel);this.node.connect(silent);silent.connect(this.context.destination);
      this.node.port.onmessage=({data}:{data:{type?:string;bytes:ArrayBuffer;level:number}})=>{
        if(data.type==='flushed'){
          this.sending=false;
          if(this.socket?.readyState===WebSocket.OPEN)this.socket.send(JSON.stringify({type:'flush'}));
          else this.flushResult?.(false);
          return;
        }
        if(this.closing)return;
        const pcm=amplifyPcm(data.bytes,gainDb);
        level(pcm.level);sample?.(pcm.bytes);
        if(!this.sending||this.socket?.readyState!==WebSocket.OPEN)return;
        if(this.socket.bufferedAmount>32000){this.close();ended();return;}
        this.socket.send(pcm.bytes);
      };
      await this.context.resume();
      const state=(value:boolean|undefined)=>value===undefined?'nicht gemeldet':value?'an':'aus';
      return `${track.label} · Eingang ${settings.sampleRate||'?'} Hz / ${settings.channelCount||'?'} Kanal/Kanäle · Kanal ${channel+1} → PCM16, 16 kHz, Mono · Browserfilter: Echo ${state(settings.echoCancellation)}, Rauschen ${state(settings.noiseSuppression)}, automatische Verstärkung ${state(settings.autoGainControl)}`;
    }catch(error){this.close();throw error;}
  }
  connect(binding:Binding, disconnected:()=>void) {
    return new Promise<void>((resolve,reject)=>{
      let ready=false;
      const ws=this.socket=new WebSocket(`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/audio?role=director`);
      this.readyTimer=setTimeout(()=>{reject(new Error('Tonverbindung wurde nicht rechtzeitig bestätigt.'));this.close();},20000);
      ws.onopen=()=>ws.send(JSON.stringify(binding));
      ws.onmessage=event=>{
        const data=JSON.parse(event.data);
        if(data.type==='ready'){clearTimeout(this.readyTimer);ready=true;this.sending=true;resolve();}
        if(data.type==='paused'){this.sending=false;this.pausing=true;}
        if(data.type==='flushed')this.flushResult?.(true);
      };
      ws.onclose=()=>{clearTimeout(this.readyTimer);if(!ready)reject(new Error('Tonverbindung konnte nicht gestartet werden.'));if(!this.closing){this.close();if(!this.pausing)disconnected();}};
      ws.onerror=()=>{if(!ready)reject(new Error('Tonverbindung fehlgeschlagen.'));};
    });
  }
  async play(pcm:ArrayBuffer,progress:(seconds:number)=>void){
    if(!pcm.byteLength||pcm.byteLength%2||pcm.byteLength>960000)throw new Error('Ungültige Testaufnahme.');
    this.replaying=true;
    for(let offset=0;offset<pcm.byteLength;offset+=3200){
      if(this.closing||!this.sending||this.socket?.readyState!==WebSocket.OPEN)throw new Error('Wiedergabeübertragung beendet.');
      if(this.socket.bufferedAmount>32000)throw new Error('Audio-Rückstau. Wiedergabe abgebrochen.');
      const end=Math.min(offset+3200,pcm.byteLength);this.socket.send(pcm.slice(offset,end));progress(end/32000);
      // Do not catch up with a burst after a slow/background browser interval.
      await new Promise(resolve=>setTimeout(resolve,(end-offset)/32));
    }
  }
  async finishInput():Promise<boolean>{
    if(!this.sending||this.closing||(!this.node&&!this.replaying))return true;
    this.pausing=true;this.stream?.getTracks().forEach(t=>{t.enabled=false;});
    return new Promise(resolve=>{
      const timer=setTimeout(()=>{this.pause();this.flushResult?.(false);},2500);
      this.flushResult=confirmed=>{clearTimeout(timer);this.flushResult=undefined;resolve(confirmed);};
      // Worklet sends its final short packet, then the WebSocket ordering barrier.
      if(this.replaying){this.sending=false;if(this.socket?.readyState===WebSocket.OPEN)this.socket.send(JSON.stringify({type:'flush'}));else this.flushResult?.(false);}
      else this.node!.port.postMessage({type:'flush'});
    });
  }
  pause(){this.sending=false;this.pausing=true;this.stream?.getTracks().forEach(t=>{t.enabled=false;});}
  close(){this.closing=true;this.sending=false;this.flushResult?.(false);clearTimeout(this.readyTimer);this.stream?.getTracks().forEach(t=>t.stop());this.node?.disconnect();void this.context?.close();this.socket?.close();}
}
