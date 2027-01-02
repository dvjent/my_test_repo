import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {randomBytes,scryptSync} from 'node:crypto';

const password=randomBytes(20).toString('hex');
const salt=randomBytes(16).toString('hex');
process.env.ADMIN_HASH=salt+':'+scryptSync(password,salt,32).toString('hex');
process.env.MODERATION_DB=':memory:';
process.env.ANNOUNCED_ADDRESS='';
const {admin}=await import('../moderation.js');

async function post(action,cookie,data={}){
  const req=Readable.from([JSON.stringify(data)]);
  req.method='POST';
  req.headers={host:'localhost',origin:'https://localhost','x-forwarded-proto':'https',
    'content-type':'application/json',cookie};
  const res={
    setHeader(name,value){if(name==='Set-Cookie') this.cookie=value;},
    writeHead(status){this.status=status;return this;},
    end(body){if(body)this.data=JSON.parse(body);}
  };
  await admin(req,res,action);
  return res;
}
async function login(seconds=7200){
  const res=await post('login',undefined,{email:'admin@omegle18.me',password});
  assert.equal(res.status,200);
  assert.ok(res.cookie.includes('HttpOnly; SameSite=Strict; Max-Age='+seconds+'; Secure'));
  return res.cookie.split(';')[0];
}

test('live feeds exclude private calls, require admin access and expire with the exact match',async()=>{
  const {registerFeeds,liveFrame}=await import('../moderation.js');
  const cookie=await login(),grid='a'.repeat(36);
  const feeds=async()=> (await post('live-feeds',cookie,{grid})).data.rows;
  assert.equal((await post('live-feeds',undefined,{grid})).status,401);
  const peers=['c','d'].map(letter=>({user:letter.repeat(64),ws:{readyState:1},send(m){this.message=m}}));
  const match={id:11,controller:new AbortController(),peers,friendship:'private'};
  for(const p of peers)p.match=match;
  registerFeeds(match);
  assert.deepEqual(await feeds(),[]);
  match.friendship=null;
  registerFeeds(match);
  const [{members}]=await feeds();
  assert.equal(members.length,2);
  assert.ok(peers.every(p=>p.message.on));
  const data='data:image/jpeg;base64,/9j/AA==';
  liveFrame(peers[0],{match:11,key:peers[0].message.key,data});
  assert.equal((await feeds())[0].members[0].frame,data);
  const second={grid:'b'.repeat(36),expanded:members[0].handle};
  assert.equal((await post('live-feeds',undefined,second)).status,401);
  assert.equal((await post('live-feeds',cookie,second)).data.rows[0].members[0].frame,null);
  assert.equal(peers[0].message.fps,10);
  assert.equal(peers[1].message.fps,5);
  await post('close-feeds',cookie,second);
  assert.equal(peers[0].message.fps,5);
  const action={handle:members[0].handle,grid,message:'Warning'};
  assert.equal((await post('warn',cookie,action)).status,200);
  assert.equal(peers[0].message.event,'moderatorWarning');
  assert.equal(peers[1].message.event,'moderating');
  await post('close-feeds',cookie,{grid});
  assert.ok(peers.every(p=>p.message.on===false));
  assert.equal((await post('warn',cookie,action)).status,409);
  match.controller.abort();
  assert.deepEqual(await feeds(),[]);
  assert.equal((await post('ban',cookie,action)).status,409);
  assert.equal((await post('live-queue',cookie)).data.rows.length,0);
});

test('review access is session-specific, bound to one random match and never follows a rematch',async()=>{
  const {flagLive,record,liveFrame}=await import('../moderation.js');
  const cookie=await login(),second=await login();
  const id=record('a'.repeat(64),'b'.repeat(64),'spam',false);
  const peer={user:'b'.repeat(64),match:{id:1,controller:new AbortController(),friendship:'private'},
    ws:{readyState:1},send(){}};
  flagLive(id,peer);
  assert.equal((await post('view',cookie,{id})).data.ended,true);
  peer.match.friendship=null;
  flagLive(id,peer);
  assert.equal((await post('view',undefined,{id})).status,401);
  const {key}=(await post('view',cookie,{id})).data;
  assert.ok(key);
  const data='data:image/jpeg;base64,/9j/AA==';
  liveFrame(peer,{match:9,key,data});
  assert.equal((await post('frame',cookie,{id,key})).data.frame,null);
  liveFrame(peer,{match:1,key,data});
  assert.equal((await post('frame',cookie,{id,key})).data.frame,data);
  assert.equal((await post('frame',second,{id,key})).data.ended,true);
  peer.match.controller.abort();
  peer.match={id:2,controller:new AbortController()};
  assert.equal((await post('view',cookie,{id})).data.ended,true);
  assert.equal((await post('frame',cookie,{id,key})).data.ended,true);
  assert.equal((await post('audit-log',cookie,{id})).data.rows[0].action,'Viewer opened');
});

test('only activity rolls the two-hour deadline and expired sessions cannot return',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const cookie=await login();
  const limit=7200000;
  t.mock.timers.tick(limit-1000);
  assert.equal((await post('activity',cookie,{age:-1})).status,400);
  assert.match((await post('activity',cookie,{age:0})).cookie,/Max-Age=7200;/);
  t.mock.timers.tick(15000);
  assert.match((await post('activity',cookie,{age:5000})).cookie,/Max-Age=7195;/);
  t.mock.timers.tick(limit-5001);
  const poll=await post('connections',cookie);
  assert.equal(poll.status,200);
  assert.equal(poll.cookie,undefined);
  t.mock.timers.tick(1);
  assert.equal((await post('activity',cookie,{age:0})).status,401);
  assert.equal((await post('connections',cookie)).status,401);
});

test('dashboard timeout is authenticated, bounded and keeps elapsed idle time',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const save=(cookie,minutes)=>post('session-timeout',cookie,{minutes});
  assert.equal((await save(undefined,30)).status,401);
  const a=await login(), b=await login();
  for(const bad of [null,0,-1,1.5,'90',1441]) assert.equal((await save(a,bad)).status,400);
  t.mock.timers.tick(61000);
  assert.match((await save(a,1)).cookie,/Max-Age=60;/);
  assert.equal((await post('connections',b)).status,401);
  const c=await login(60);
  t.mock.timers.tick(59000);
  assert.match((await post('activity',a,{age:0})).cookie,/Max-Age=60;/);
  t.mock.timers.tick(1000);
  assert.match((await save(a,1440)).cookie,/Max-Age=86400;/);
  assert.equal((await post('connections',c)).status,401);
  t.mock.timers.tick(3*3600000);
  assert.equal((await post('connections',a)).status,200);
  assert.equal((await save(a,120)).status,200);
});

test('routing preferences require admin and accept only bounded settings',async()=>{
  const cookie=await login();
  const valid={delay:2000,retry:30,capacity:100};
  assert.equal((await post('routing',undefined,valid)).status,401);
  for(const bad of [{delay:9000},{retry:1},{capacity:-1}]){
    assert.equal((await post('routing',cookie,{...valid,...bad})).status,400);
  }
  assert.deepEqual((await post('routing',cookie,valid)).data,valid);
  assert.equal((await post('connections',cookie)).data.capacity,100);
});

test('quality profiles require an admin and reject unsupported settings',async()=>{
  const cookie=await login();
  const stable={profile:'stable',desktop:480,mobile:480,fps:30,adaptive:false,recovery:4};
  assert.deepEqual((await import('../moderation.js')).videoQuality,stable);
  assert.equal((await post('video-quality',cookie,{...stable,adaptive:true})).status,400);
  assert.deepEqual((await post('video-quality',cookie,stable)).data,stable);
  const valid={profile:'balanced',desktop:720,mobile:480,fps:24,adaptive:true,recovery:4};
  assert.equal((await post('video-quality',undefined,valid)).status,401);
  for(const bad of [{profile:'other'},{desktop:2160},{mobile:0},{fps:90},{adaptive:'false'},{recovery:-1}]){
    assert.equal((await post('video-quality',cookie,{...valid,...bad})).status,400);
  }
  assert.deepEqual((await post('video-quality',cookie,valid)).data,valid);
  assert.deepEqual((await import('../moderation.js')).videoQuality,valid);
});

test('logout revokes one session and password changes revoke all',async()=>{
  const a=await login(), b=await login(), c=await login();
  assert.equal((await post('logout',a)).status,200);
  assert.equal((await post('activity',a,{age:0})).status,401);
  assert.equal((await post('connections',b)).status,200);
  assert.equal((await post('change',b,{password,newPassword:password+'x'})).status,200);
  for(const cookie of [b,c]) assert.equal((await post('connections',cookie)).status,401);
});
