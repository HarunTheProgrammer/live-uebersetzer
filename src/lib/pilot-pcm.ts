export function amplifyPcm(input:ArrayBuffer,gainDb:number){
  if(!Number.isFinite(gainDb)||gainDb<0||gainDb>18||input.byteLength%2)throw new Error('Ungültige Audioverstärkung.');
  const output=input.slice(0),view=new DataView(output),factor=10**(gainDb/20);
  let energy=0,clipped=0;
  for(let i=0;i<view.byteLength;i+=2){
    const raw=Math.round(view.getInt16(i,true)*factor);
    if(raw>32767||raw< -32768)clipped++;
    const value=Math.max(-32768,Math.min(32767,raw));view.setInt16(i,value,true);energy+=(value/32768)**2;
  }
  return {bytes:output,level:Math.sqrt(energy/Math.max(1,view.byteLength/2)),clipped};
}

// Import only short PCM WAVs. No browser decoder, resampling or silent channel mix.
export function readPcmWav(buffer:ArrayBuffer){
  const view=new DataView(buffer),bytes=new Uint8Array(buffer);
  const text=(at:number,n:number)=>String.fromCharCode(...bytes.subarray(at,at+n));
  const invalid=()=>new Error('Bitte eine WAV-Aufnahme mit PCM16, 16 kHz, Mono und höchstens 30 Sekunden wählen.');
  if(bytes.length<44||bytes.length>2_000_000||text(0,4)!=='RIFF'||text(8,4)!=='WAVE'||view.getUint32(4,true)+8!==bytes.length)throw invalid();
  let format=false,pcm:ArrayBuffer|undefined;
  for(let at=12;at+8<=bytes.length;){
    const kind=text(at,4),size=view.getUint32(at+4,true),start=at+8;
    if(start+size>bytes.length)throw invalid();
    if(kind==='fmt '){if(format||size<16||view.getUint16(start,true)!==1||view.getUint16(start+2,true)!==1||view.getUint32(start+4,true)!==16000||view.getUint32(start+8,true)!==32000||view.getUint16(start+12,true)!==2||view.getUint16(start+14,true)!==16)throw invalid();format=true;}
    if(kind==='data'){if(pcm||!size||size%2||size>960000)throw invalid();pcm=buffer.slice(start,start+size);}
    at=start+size+(size%2);
  }
  if(!format||!pcm)throw invalid();return pcm;
}
