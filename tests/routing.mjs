import test from 'node:test';
import assert from 'node:assert/strict';
import {upgrades} from '../upgrade.js';
import {routeManager,mediaProgress} from '../routing.js';

const iceServers=[{urls:'stun:example.org'},{urls:'turn:example.org'}];
function harness(t,routing={},offerer=true){
  t.mock.timers.enable({apis:['setTimeout']});
  const pcs=[],signals=[];
  class Peer{
    constructor(config){
      this.config=config;pcs.push(this);
      this.connectionState='connected';this.signalingState='stable';
    }
    getSenders(){return ['video','audio'].map(kind=>({track:{kind}}))}
    addTrack(track){return {track,async replaceTrack(next){this.track=next}}}
    async getStats(){this.frames=(this.frames??0)+1;return stats(this.frames)}
    getConfiguration(){return this.config}
    setConfiguration(config){this.config=config}

    createOffer(){return {type:'offer',sdp:'a=candidate:test'}}
    createAnswer(){return {type:'answer',sdp:'a=candidate:test'}}
    setLocalDescription(s){this.localDescription=s;this.iceGatheringState='complete';this.signalingState='have-local-offer'}
    async setRemoteDescription(s){
      this.remoteDescription=s;
      for(const {track} of this.getSenders())this.ontrack({track:{...track,readyState:'live'}});
    }
    close(){this.closed=true}
  }
  globalThis.MediaStream=class{tracks=[];addTrack(t){this.tracks.push(t)} getTracks(){return this.tracks}};
  globalThis.RTCPeerConnection=Peer;
  t.after(()=>{delete globalThis.MediaStream;delete globalThis.RTCPeerConnection});
  let restarts=0;
  const m=routeManager({offerer,iceServers,routing},()=>{restarts++;m.enableRelay()},async s=>signals.push(s),t=>{t.adopted=true});
  const tick=async ms=>{t.mock.timers.tick(ms);await new Promise(resolve=>setImmediate(resolve))};
  return {m,pcs,signals,tick,count:()=>restarts};
}
test('only STUN initially, fallback after answer and configurable delay',async t=>{
  const {m,tick,count}=harness(t);
  assert.deepEqual(m.pc.config.iceServers,iceServers.slice(0,1));
  m.answered();
  await tick(3999);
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
function stats(n,route='host'){
  return new Map([
    ['t',{type:'transport',selectedCandidatePairId:'selected'}],
    ['selected',{localCandidateId:'a',remoteCandidateId:'b'}],
    ['a',{candidateType:'host'}],['b',{candidateType:route}],
    ['audio',{type:'inbound-rtp',kind:'audio',bytesReceived:n*80}],
    ['video',{type:'inbound-rtp',kind:'video',framesDecoded:n,bytesReceived:n*200}]
  ]);
}
test('no upgrade on relay, a frozen picture or absent audio',()=>{
  const start=mediaProgress(stats(1));
  assert.equal(mediaProgress(stats(2,'relay'),start),null);
  const stalled=stats(2);
  stalled.get('video').framesDecoded=1;
  assert.equal(mediaProgress(stalled,start).ready,false);
  const silent=stats(2);
  silent.delete('audio');
  assert.equal(mediaProgress(silent,start).ready,false);
  assert.equal(mediaProgress(stats(2),start).ready,true);
});
test('keep the verified media link itself only after bilateral commit',async t=>{
  const {m,tick,count,pcs,signals}=harness(t);
  m.enableRelay();
  m.sample('turn');
  await tick(10000);
  assert.equal(signals[0].type,'offer');
  assert.deepEqual(pcs[1].config.iceServers,iceServers.slice(0,1));
  await m.probe({id:1,type:'answer',sdp:'answer'});
  await tick(400);
  assert.equal(signals.at(-1).type,'ready');
  assert.equal(m.pc,pcs[0]);
  assert.ok(!m.pc.closed);
  m.probe({id:1,type:'commit'});
  assert.equal(m.pc,pcs[1]);
  assert.ok(pcs[0].closed);
  assert.equal(count(),0);
  assert.equal(m.sample('direct').successes,1);
  m.enableRelay();
  assert.deepEqual(m.pc.config.iceServers,iceServers);
  m.close();
});
test('skip closes trial and ignores late responses',async t=>{
  const {m,tick,pcs}=harness(t);
  m.sample('turn');
  await tick(10000);
  m.close();
  m.probe({id:1,type:'commit'});
  await tick(400000);
  assert.equal(pcs.length,2);
  assert.ok(pcs[1].closed);
  assert.equal(m.pc,pcs[0]);
});
test('simultaneous mode with rechecks off',async t=>{
  const {m,tick,count,pcs}=harness(t,{delay:0,retry:0});
  assert.deepEqual(m.pc.config.iceServers,iceServers);
  m.answered();m.sample('turn');
  await tick(300000);
  assert.equal(count(),0);
  assert.equal(pcs.length,1);
});
test('timeouts retain working call and continue after backoff',async t=>{
  const {m,tick,pcs}=harness(t);
  m.sample('turn');
  for(const seconds of [10,30,60,120,300,300]){
    const n=pcs.length;
    await tick(seconds*1000-1);
    assert.equal(pcs.length,n);
    await tick(1);
    await tick(16000);
    assert.ok(pcs[n].closed);
    assert.equal(m.pc,pcs[0]);
  }
  m.close();
});
test('remote network change advances the next check, Direct cancels it',async t=>{
  const {m,tick,pcs}=harness(t);
  m.sample('turn');
  m.probe({type:'network'});
  await tick(1500);
  assert.equal(pcs.length,2);
  m.probe({id:1,type:'cancel'});
  m.sample('direct');
  await tick(60000);
  assert.equal(pcs.length,2);
  m.close();
});
test('both peers must confirm the same attempt before promotion',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const events=[];
  const c=upgrades((side,msg)=>events.push([side,msg.type]));
  const sdp='m=audio 9 RTP\r\nm=video 9 RTP\r\n';
  const offer={type:'offer',id:1,sdp};
  assert.ok(!c.receive(1,offer,0));
  assert.ok(!c.receive(0,{...offer,sdp:sdp+'a=candidate:x typ relay\r\n'},0));
  assert.ok(c.receive(0,offer,0));
  assert.ok(!c.receive(0,{id:1,type:'ready'}));
  assert.ok(c.receive(1,{id:1,type:'answer',sdp}));
  c.receive(0,{id:1,type:'ready'});
  c.receive(0,{id:1,type:'ready'});
  assert.equal(events.length,2);
  c.receive(1,{id:1,type:'ready'});
  assert.deepEqual(events.slice(2),[[0,'commit'],[1,'commit']]);
  assert.ok(!c.receive(0,offer,10000));
  assert.ok(c.receive(0,{...offer,id:2},10000));
  t.mock.timers.tick(18000);
  assert.deepEqual(events.slice(-2),[[0,'cancel'],[1,'cancel']]);
  assert.ok(!c.receive(1,{id:2,type:'ready'}));
  c.close();
});
