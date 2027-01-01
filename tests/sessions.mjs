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

test('logout revokes one session and password changes revoke all',async()=>{
  const a=await login(), b=await login(), c=await login();
  assert.equal((await post('logout',a)).status,200);
  assert.equal((await post('activity',a,{age:0})).status,401);
  assert.equal((await post('connections',b)).status,200);
  assert.equal((await post('change',b,{password,newPassword:password+'x'})).status,200);
  for(const cookie of [b,c]) assert.equal((await post('connections',cookie)).status,401);
});
