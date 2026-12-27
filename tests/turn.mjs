import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';

delete process.env.TURN_HOST;
delete process.env.TURN_CREDENTIAL;
const missing=await import('../turn.js?missing');
assert.equal(missing.turnConfigured(),false);
assert.throws(()=>missing.iceServers());
const credential=randomUUID();
process.env.TURN_CREDENTIAL=credential;
const turn=await import('../turn.js?configured');
assert.equal(turn.turnConfigured(),true);
assert.equal(process.env.TURN_CREDENTIAL,undefined);
assert.deepEqual(turn.iceServers(),[
  {urls:'stun:stun1.l.google.com:19302'},
  {urls:'stun:stun-turn.chattooi.com:3478'},
  {urls:'turn:stun-turn.chattooi.com:3478?transport=udp',username:'chattoo1',credential},
  {urls:'turn:stun-turn.chattooi.com:3478?transport=tcp',username:'chattoo1',credential}
]);
for(const name of ['index.html','client.js','admin.js','admin.html']){
  assert(!readFileSync(name,'utf8').includes('chattoo1'));
}
console.log('Exact ICE configuration and missing credential checks passed');
