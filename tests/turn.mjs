import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';

delete process.env.TURN_HOST;
delete process.env.TURN_CREDENTIAL;
delete process.env.TURN_SHARED_SECRET;
delete process.env.TURN_PORT;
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

const secret=randomUUID().replaceAll('-','').repeat(2);
process.env.TURN_SHARED_SECRET=secret;
process.env.TURN_CREDENTIAL=credential;
process.env.TURN_PORT='3479';
const before=Math.floor(Date.now()/1000);
const rest=await import('../turn.js?rest');
assert.equal(process.env.TURN_SHARED_SECRET,undefined);
const servers=rest.iceServers();
const [udp,tcp]=servers.slice(-2);
assert.equal(udp.username,tcp.username);
assert.equal(udp.credential,tcp.credential);
assert.match(udp.urls,/:3479\?transport=udp$/);
assert(!JSON.stringify(servers).includes(secret));
assert(!JSON.stringify(servers).includes(credential));
const expiry=Number(udp.username.split(':')[0]);
assert(expiry>=before+3600 && expiry<=Math.floor(Date.now()/1000)+3600);
assert.notEqual(rest.iceServers().at(-1).username,udp.username);
process.env.TURN_SHARED_SECRET='';
process.env.TURN_CREDENTIAL=credential;
await assert.rejects(import('../turn.js?empty'),/TURN_SHARED_SECRET/);
process.env.TURN_PORT='65536';
await assert.rejects(import('../turn.js?port'),/TURN_PORT/);
console.log('Temporary TURN credentials, expiry and configuration checks passed');
