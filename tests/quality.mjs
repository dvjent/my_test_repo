import test from 'node:test';
import assert from 'node:assert/strict';
import {layerPolicy} from "../analytics.js";
import {measure,adaptiveVideo,recovery,cameraLayers} from '../quality.js';

test('selected route, interval packet loss and send pressure are independent',()=>{
  const stats=new Map([
    ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
    ['old',{id:'old',type:'candidate-pair',nominated:true,state:'succeeded',currentRoundTripTime:2}],
    ['pair',{id:'pair',type:'candidate-pair',currentRoundTripTime:.09,availableOutgoingBitrate:2000000}],
    ['video',{id:'video',type:'inbound-rtp',packetsReceived:1000,packetsLost:100}]
  ]);
  const first=measure([stats]);
  assert.equal(first.level,4);
  Object.assign(stats.get('video'),{bytesReceived:10000,packetsReceived:1080,packetsLost:120});
  const second=measure([stats],first.counters);
  assert.equal(second.rtt,90);
  assert.equal(second.loss,20);
  assert.equal(second.rxBytes,10000);
  assert.equal(second.level,1);
  assert.equal(second.send,4);
  stats.get('pair').availableOutgoingBitrate=450000;
  assert.equal(measure([stats]).send,2);
  assert.equal(measure([stats],undefined,true).send,4);
  stats.set('feedback',{type:'remote-inbound-rtp',fractionLost:.15});
  assert.equal(measure([stats]).send,1);
  assert.equal(measure([new Map()]).level,0);
});

test('video caps back off immediately and ramp gradually on both paths',async()=>{
  for(const mode of ['p2p','mediasoup']){
    const caps=[];
    const sender=mode==='p2p'?{
      getParameters:()=>({encodings:[{active:true}]}),
      setParameters:({encodings})=>caps.push(encodings[0].maxBitrate)
    }:{setRtpEncodingParameters:({maxBitrate})=>caps.push(maxBitrate)};
    const adapt=adaptiveVideo();
    for(const level of [4,1,4,1,4,4,4,4,4,4]) await adapt(sender,level);
    assert.deepEqual(caps,[1500000,180000,400000,800000,1500000]);
    await adapt({getParameters(){throw Error('unavailable')}},1);
  }
});

test('short interruptions, retries, successful recovery and match cleanup',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const events=[];
  const r=recovery(link=>events.push(link),state=>events.push(state),()=>events.push('timeout'));
  const tick=async ms=>{t.mock.timers.tick(ms);await Promise.resolve()};
  r.state('peer','disconnected');
  await tick(1000);
  r.state('peer','connected');
  await tick(20000);
  assert.deepEqual(events,[true,false]);
  r.state('send','failed');
  r.state('recv','failed');
  await tick(1);
  r.state('send','connected');
  await tick(6000);
  r.state('recv','connected');
  assert.deepEqual(events.slice(2),[true,'send','recv','recv',false]);
  r.state('peer','disconnected');
  r.close();
  await tick(20000);
  assert.equal(events.at(-1),true);
  r.state('peer','failed');
  await tick(1);
  await tick(6000);
  await tick(10000);
  assert.deepEqual(events.slice(-4),[true,'peer','peer','timeout']);
});

test('VP8 camera policies respect available pixels and device limits',()=>{
  assert.deepEqual(cameraLayers({width:1280,height:720},false).map(e=>e.maxBitrate),[150000,500000,1500000]);
  assert.deepEqual(cameraLayers({width:640,height:480},true).map(e=>e.scaleResolutionDownBy),[2,1]);
  assert.equal(cameraLayers({width:320,height:240},false),undefined);
  assert.equal(cameraLayers({width:640,height:480},true,true),undefined);
});

test('simulcast preserves per-layer caps under pressure and restores quality in steps',async()=>{
  const calls=[],output={rtpParameters:{encodings:[{},{},{}]},
    async setMaxSpatialLayer(n){calls.push(n);this.maxSpatialLayer=n}};
  const adapt=adaptiveVideo();
  for(const score of [4,1,4,4,4,4,4,4]) await adapt(output,score);
  assert.deepEqual(calls,[0,1,2]);
  const ceiling=layerPolicy(3);
  assert.deepEqual([ceiling(10,0),ceiling(4,0),ceiling(9,6),ceiling(10,null),
    ceiling(10,0),ceiling(10,0),ceiling(9,0),ceiling(9,0)],[2,1,0,0,0,1,1,2]);
});
