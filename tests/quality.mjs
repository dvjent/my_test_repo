import test from 'node:test';
import assert from 'node:assert/strict';
import {layerPolicy} from "../analytics.js";
import {frameRate,measure,adaptiveVideo,recovery,cameraLayers,cameraPolicy,tuneCamera} from '../quality.js';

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
  const high={profile:'high',desktop:720,mobile:720,fps:30,recovery:4,adaptive:true};
  const hd={width:1280,height:720};
  const desktop=cameraPolicy(high,false,false),mobile=cameraPolicy(high,true,false);
  assert.deepEqual(cameraLayers(hd,desktop,2).map(e=>e.maxBitrate),[250000,900000,2500000]);
  assert.deepEqual(cameraLayers(hd,mobile,8).map(e=>e.maxBitrate),[200000,600000,1800000]);
  assert.deepEqual(cameraLayers(hd,mobile,4).map(e=>e.scaleResolutionDownBy),[2,1]);
  assert.equal(cameraLayers({width:320,height:240},desktop,8),undefined);
  assert.equal(cameraLayers(hd,cameraPolicy(high,true,true),8),undefined);
  const economy=cameraPolicy({...high,profile:'economy',fps:15},false,false);
  assert.ok(cameraLayers(hd,economy,8).every(e=>e.maxFramerate<=15 && e.maxBitrate<=500000));
});

test('FPS uses native, decoded or displayed frames and distinguishes stalls from missing counters',()=>{
  const old={decoded:100,presented:10,played:0};
  assert.equal(frameRate(29,{played:0},old,2000),29);
  assert.equal(frameRate(0,{decoded:150,played:0},old,2000),25);
  assert.equal(frameRate(undefined,{decoded:100,presented:70},old,2000),30);
  assert.equal(frameRate(null,{played:0},old,2000),null);
  assert.equal(frameRate(null,{decoded:100},old,2000),0);
  assert.equal(frameRate(null,{decoded:1},old,2000),null);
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

test('visible HD freezes at low FPS briefly limit the ceiling despite a good score',()=>{
  const policy=layerPolicy(3);
  const sample={width:1280,height:720,background:false,paused:false,fps:6};
  const run=(freezes,changes={})=>policy(10,0,{...sample,freezes,...changes});
  assert.deepEqual([run(0),run(1),run(2),run(2,{fps:25}),run(2,{fps:26})],[2,2,1,1,2]);
  assert.equal(run(3,{background:true}),2);
  assert.equal(run(4,{background:true}),2);
});

test('camera tries VGA after HD rejection, verifies the actual mode and preserves orientation',async()=>{
  for(const portrait of [true,false]){
    for(const rejectHD of [true,false]){
      let size=portrait?[240,320]:[320,240];
      const attempts=[];
      const track={
        getSettings:()=>({width:size[0],height:size[1]}),
        getConstraints:()=>({deviceId:{exact:'selected'}}),
        async applyConstraints({deviceId,width,height,frameRate}){
          assert.equal(deviceId.exact,'selected');
          assert.equal(frameRate.max,30);
          attempts.push([width.exact,height.exact]);
          if(attempts.length===1){
            if(rejectHD) throw new DOMException('Unavailable','OverconstrainedError');
            return;
          }
          size=[width.exact,height.exact];
        }
      };
      await tuneCamera(track,{target:720,fps:30});
      assert.deepEqual(attempts,portrait?[[720,1280],[480,640]]:[[1280,720],[640,480]]);
      assert.deepEqual(size,portrait?[480,640]:[640,480]);
    }
  }
});

test('stable keeps one VGA stream with browser congestion control on desktop and mobile',async()=>{
  for(const mobile of [false,true]){
    const policy=cameraPolicy({profile:'stable',desktop:480,mobile:480,fps:30,adaptive:false},mobile,false);
    assert.equal(policy.cap,1500000);
    assert.equal(policy.target,480);
    assert.equal(cameraLayers({width:640,height:480},policy,8),undefined);
    const calls=[];
    const adapt=adaptiveVideo(policy);
    for(const level of [4,1,2,3,4]) await adapt({setRtpEncodingParameters:p=>calls.push(p)},level);
    assert.deepEqual(calls,[]);
  }
});
