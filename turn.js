import {createHmac,randomUUID} from 'node:crypto';

const password=process.env.TURN_CREDENTIAL;
const secret=process.env.TURN_SHARED_SECRET;
delete process.env.TURN_CREDENTIAL;
delete process.env.TURN_SHARED_SECRET;
const loopback=!process.env.ANNOUNCED_ADDRESS && process.env.TURN_HOST==='127.0.0.1';
const host=loopback?'127.0.0.1':'stun-turn.chattooi.com';
export const turnPort=Number(process.env.TURN_PORT ?? 3478);
if(!Number.isInteger(turnPort) || turnPort<1 || turnPort>65535) throw Error('Invalid TURN_PORT');
if(secret!==undefined && (!/^[a-f0-9]{64}$/i.test(secret) || secret===password)){
  throw Error('TURN_SHARED_SECRET must be a separate 32-byte hex secret');
}
export function turnConfigured(){
  return Boolean(secret || password?.trim());
}

export function turnAuth(){
  return secret?'Temporary · 1 hour':turnConfigured()?'Static':'Unconfigured';
}

export function iceServers(){
  if(!turnConfigured()) throw Error('TURN is not configured');
  // coturn REST authentication signs the expiry and an opaque, unique identifier.
  const username=secret?Math.floor(Date.now()/1000)+3600+':'+randomUUID():'chattoo1';
  const credential=secret?createHmac('sha1',secret).update(username).digest('base64'):password;
  const endpoint=host+':'+turnPort;
  return [
    ...(loopback?[]:[{urls:'stun:stun1.l.google.com:19302'}]),
    {urls:'stun:'+endpoint},
    {urls:'turn:'+endpoint+'?transport=udp',username,credential},
    {urls:'turn:'+endpoint+'?transport=tcp',username,credential}
  ];
}
