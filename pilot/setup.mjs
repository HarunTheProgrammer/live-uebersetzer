import {readFileSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
let template=readFileSync('.env.pilot.example','utf8');
for(const name of ['READER_CODE','MODERATOR_PASSWORD','DIRECTOR_PASSWORD'])template=template.replace(`${name}=`,`${name}=${randomBytes(18).toString('base64url')}`);
try{writeFileSync('.env.pilot.local',template,{flag:'wx',mode:0o600});console.log('Created .env.pilot.local. Open this ignored file locally for access codes.');}
catch(e){if(e.code==='EEXIST')console.log('.env.pilot.local already exists; no changes made.');else throw e;}
