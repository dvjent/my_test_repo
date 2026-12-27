import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createHmac,randomUUID} from 'node:crypto';
import {isIPv4} from 'node:net';

const host=process.env.TURN_HOST || process.env.ANNOUNCED_ADDRESS;
const file=process.env.MODERATION_DB && join(dirname(process.env.MODERATION_DB),'turn.secret');

// Read on demand so installing the relay does not require an app restart.
export function turnKey(){
  if(!isIPv4(host) || !file) return null;
  try{
    const key=readFileSync(file,'utf8').trim();
    return /^[0-9a-f]{64}$/.test(key)?key:null;
  }catch{return null;}
}

export function iceServers(key){
  const username=Math.floor(Date.now()/1000)+3600+':'+randomUUID();
  const credential=createHmac('sha1',key).update(username).digest('base64');
  return [
    {urls:'stun:'+host+':3478'},
    {urls:['turn:'+host+':3478?transport=udp','turn:'+host+':3478?transport=tcp'],username,credential}
  ];
}
