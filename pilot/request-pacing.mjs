import {setTimeout as delay} from 'node:timers/promises';

export function retryDelay(response,payload,now=Date.now()){
  const header=response.headers?.get?.('retry-after');
  const fromHeader=header?(Number.isFinite(Number(header))?Number(header)*1000:Date.parse(header)-now):0;
  const info=payload?.error?.details?.find(d=>d['@type']?.endsWith('/google.rpc.RetryInfo'));
  const raw=info?.retryDelay,fromBody=typeof raw==='string'&&/^\d+(\.\d+)?s$/.test(raw)?Number(raw.slice(0,-1))*1000:0;
  return Math.max(0,Number.isFinite(fromHeader)?fromHeader:0,fromBody);
}

export class RequestPacing {
  constructor({intervalMs=2000,now=Date.now,sleep=(ms,signal)=>delay(ms,undefined,{signal}),random=Math.random}={}){Object.assign(this,{intervalMs,now,sleep,random});this.models=new Map();}
  state(model){if(!this.models.has(model))this.models.set(model,{next:0,blockedUntil:0,rateLimits:0,requests:0});return this.models.get(model);}
  async wait(model,signal){
    const state=this.state(model);
    while(true){
      signal.throwIfAborted();const wait=Math.max(state.next,state.blockedUntil)-this.now();
      if(wait>0){await this.sleep(wait,signal);continue;}
      state.next=this.now()+this.intervalMs;state.requests++;return;
    }
  }
  blocked(model,minimumMs,attempt){
    const state=this.state(model),backoff=Math.min(120000,30000*2**(attempt-1))+Math.floor(this.random()*1000);
    state.rateLimits++;state.blockedUntil=Math.max(state.blockedUntil,this.now()+Math.max(minimumMs,backoff));
  }
  snapshot(){return [...this.models].map(([model,s])=>({model,requests:s.requests,rateLimits:s.rateLimits,waitMs:Math.max(0,s.blockedUntil-this.now())}));}
}
