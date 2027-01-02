import test from 'node:test';
import assert from 'node:assert/strict';
import {routeManager} from '../routing.js';

const iceServers=[{urls:'stun:example.org'},{urls:'turn:example.org'}];
function harness(t,routing={},offerer=true){
  t.mock.timers.enable({apis:['setTimeout']});
  const pcs=[],signals=[];
  class Peer{
    constructor(config){this.config=config;pcs.push(this)}
    getConfiguration(){return this.config}
    setConfiguration(config){this.config=config}
    createDataChannel(){return this.channel={}}
    createOffer(){return {type:'offer',sdp:'a=candidate:test'}}
    createAnswer(){return {type:'answer',sdp:'a=candidate:test'}}
    setLocalDescription(s){this.localDescription=s;this.iceGatheringState='complete';this.signalingState='have-local-offer'}
    async setRemoteDescription(s){this.remoteDescription=s}
    close(){this.closed=true}
  }
  globalThis.RTCPeerConnection=Peer;
  t.after(()=>{delete globalThis.RTCPeerConnection});
  let restarts=0;
  const m=routeManager({offerer,iceServers,routing},()=>{restarts++;m.enableRelay()},s=>signals.push(s));
  const tick=async ms=>{t.mock.timers.tick(ms);await new Promise(resolve=>setImmediate(resolve))};
  return {m,pcs,signals,tick,count:()=>restarts};
}
test('only STUN initially, fallback after answer and configurable delay',async t=>{
  const {m,tick,count}=harness(t);
  assert.deepEqual(m.pc.config.iceServers,iceServers.slice(0,1));
  m.answered();
  await tick(1999);
  assert.equal(count(),0);
  await tick(1);
  assert.equal(count(),1);
  assert.deepEqual(m.pc.config.iceServers,iceServers);
});
test('early direct playback cancels fallback',async t=>{
  const {m,tick,count}=harness(t);
  m.answered();m.pc.iceConnectionState='completed';m.state();
  await tick(3000);
  assert.equal(count(),0);
});
test('failed direct probes back off without touching media, success permits renegotiation',async t=>{
  const {m,tick,count,pcs,signals}=harness(t);
  m.enableRelay();m.pc.connectionState='connected';
  m.sample('turn');
  await tick(30000);
  assert.equal(signals.length,1);
  assert.equal(pcs[1].config.iceServers.length,1);
  await tick(12000);
  assert.ok(pcs[1].closed);
  await tick(59999);
  assert.equal(pcs.length,2);
  await tick(1);
  assert.equal(count(),0);
  m.probe({id:2,type:'answer',sdp:'answer'});
  pcs[2].channel.onopen();
  assert.equal(count(),1);
  m.sample('direct');
  await tick(120000);
  assert.equal(pcs.length,3);
  assert.ok(!m.pc.closed);
});
test('skip closes pending probe and ignores late success',async t=>{
  const {m,tick,count,pcs}=harness(t);
  m.pc.connectionState='connected';
  m.sample('turn');
  await tick(30000);
  m.close();
  pcs[1].channel.onopen();
  await tick(120000);
  assert.equal(count(),0);
  assert.equal(pcs.length,2);
  assert.ok(pcs[1].closed);
});
test('simultaneous mode with rechecks off',async t=>{
  const {m,tick,count,pcs}=harness(t,{delay:0,retry:0});
  assert.deepEqual(m.pc.config.iceServers,iceServers);
  m.answered();m.pc.connectionState='connected';m.sample('turn');
  await tick(300000);
  assert.equal(count(),0);
  assert.equal(pcs.length,1);
});
test('three probes maximum and only the offerer schedules them',async t=>{
  const {m,tick,pcs}=harness(t);
  m.pc.connectionState='connected';
  m.sample('turn');
  for(const seconds of [30,60,120]){
    await tick(seconds*1000);
    await tick(12000);
  }
  m.sample('turn');
  await tick(500000);
  assert.equal(pcs.length,4);
  assert.ok(pcs.slice(1).every(pc=>pc.closed));
});
test('responder only answers current data checks, never starts a restart',async t=>{
  const {m,tick,pcs,signals,count}=harness(t,{},false);
  m.answered();
  m.pc.connectionState='connected';
  m.sample('turn');
  await tick(60000);
  assert.equal(pcs.length,1);
  m.probe({id:1,type:'offer',sdp:'offer'});
  await tick(1);
  assert.equal(signals[0].type,'answer');
  await tick(12000);
  m.probe({id:1,type:'offer',sdp:'offer'});
  assert.equal(pcs.length,2);
  assert.equal(count(),0);
});
