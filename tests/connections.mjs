import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {analytics} from '../analytics.js';
import {summarize,videoDetails} from '../sampling.js';

const stats=new Map([
  ['a',{candidateType:'host',address:'192.0.2.1'}],['b',{candidateType:'relay'}],
  ['used',{type:'candidate-pair',localCandidateId:'a',remoteCandidateId:'a'}],
  ['other',{type:'candidate-pair',localCandidateId:'a',remoteCandidateId:'b',nominated:true,state:'succeeded'}],
  ['t',{type:'transport',selectedCandidatePairId:'used'}],
  ['audio',{type:'outbound-rtp',bytesSent:123}],['video',{type:'outbound-rtp',bytesSent:456}]
]);
assert.deepEqual(summarize(stats),{route:'direct',bytes:579});
stats.delete('t');
assert.equal(summarize(stats).route,'turn');
stats.delete('b');
assert.equal(summarize(stats).route,'unknown');
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT)');
const metrics=analytics(db);
function play(mode,route){
  const call=metrics.start(mode);
  for(const side of [0,1]){
    call.report(side,'playing');
    call.report(side,'playing');
    call.report(side,{route},0);
    call.report(side,{route,path:route,ms:5000,bytes:500000},5000);
    call.report(side,{route,path:route,ms:5000,bytes:500000},5001);
  }
  return call;
}
const direct=play('p2p','direct');
assert.equal(metrics.snapshot().p2p.direct,1);
assert.equal(direct.live(5100).peers[0].tx,800);
assert.equal(direct.live(21000).peers[0].state,'Stats delayed');
direct.finish();
direct.finish();
const changed=play('p2p','direct');
changed.report(1,{route:'turn',path:'unknown',ms:5000,bytes:20000},10000);
changed.report(1,'failed');
changed.finish();
play('mediasoup','turn').finish();
play('mediasoup','direct').finish();
play('p2p','unknown').finish();
const failed=metrics.start('p2p');
failed.report(0,'failed');
failed.report(1,'failed');
failed.finish();
metrics.start('p2p').finish();
const {p2p,mediasoup,active}=analytics(db).snapshot();
assert.equal(active,0);
assert.deepEqual(p2p,{attempts:5,connected:3,direct:1,turn:1,unknown:1,failed:1,dropped:1,endedEarly:1,bytes:3020000,saved:2000000,ms:35000});
assert.equal(mediasoup.saved,0);
assert.equal(mediasoup.turn,1);
assert.equal(mediasoup.direct,0);
console.log('Selected routes, call outcomes, byte totals and persistence passed');

const mixed=analytics(db);
const before=mixed.snapshot().intervals;
const session=mixed.start('p2p');
const now=performance.now();
for(const side of [0,1]){
  session.report(side,'playing');
  session.report(side,{route:'turn'},now-15000);
  session.report(side,{route:'turn',path:'turn',bytes:500000,ms:5000},now-10000);
}
assert.deepEqual(mixed.snapshot().relay,{calls:1,kbps:1600,missing:0});
for(const side of [0,1]){
  session.report(side,{route:'direct',path:'direct',bytes:5000,ms:5000},now-5000);
  session.report(side,{route:'direct',path:'direct',bytes:300000,ms:5000},now);
}
const peer=session.live().peers[0];
assert.equal(peer.initial,'turn');
assert.equal(peer.route,'direct');
assert.equal(peer.changes,1);
assert.equal(mixed.snapshot().relay.calls,0);
session.finish();
const after=analytics(db).snapshot().intervals;
for(const [key,bytes] of Object.entries({turn:1000000,direct:600000,unknown:10000})){
  assert.equal(after[key].ms-before[key].ms,10000);
  assert.equal(after[key].bytes-before[key].bytes,bytes);
}

const media=new Map([
  ['transport',{type:'transport',selectedCandidatePairId:'using'}],
  ['using',{localCandidateId:'local'}],
  ['local',{candidateType:'relay',relayProtocol:'tcp'}],
  ['encoder',{mimeType:'video/VP9'}],
  ['repair',{mimeType:'video/rtx'}],
  ['video',{type:'outbound-rtp',kind:'video',codecId:'encoder',bytesSent:7000}],
  ['audio',{type:'outbound-rtp',kind:'audio',bytesSent:1200}],
  ['retry',{type:'outbound-rtp',kind:'video',codecId:'repair',bytesSent:600}]
]);
assert.deepEqual(videoDetails(media),{codec:'VP9',protocol:'TCP',videoBytes:7000});
const activeRoute=mixed.start('p2p');
activeRoute.report(0,'playing');
activeRoute.report(0,{route:'turn',attempts:7,successes:1,result:'timeout',next:300,protocol:'TCP',codec:'VP9'},0);
assert.equal(activeRoute.live(4000).peers[0].next,296);
assert.equal(activeRoute.live(4000).peers[0].attempts,7);
activeRoute.finish();
