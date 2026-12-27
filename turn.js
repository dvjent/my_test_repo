// Docker supplies the credential at runtime. Keep it out of child processes.
const credential=process.env.TURN_CREDENTIAL;
delete process.env.TURN_CREDENTIAL;
const loopback=!process.env.ANNOUNCED_ADDRESS && process.env.TURN_HOST==='127.0.0.1';
const host=loopback?'127.0.0.1':'stun-turn.chattooi.com';
const username='chattoo1';

export function turnConfigured(){
  return Boolean(credential?.trim());
}

export function iceServers(){
  if(!turnConfigured()) throw Error('TURN is not configured');
  return [
    ...(loopback?[]:[{urls:'stun:stun1.l.google.com:19302'}]),
    {urls:'stun:'+host+':3478'},
    {urls:'turn:'+host+':3478?transport=udp',username,credential},
    {urls:'turn:'+host+':3478?transport=tcp',username,credential}
  ];
}
