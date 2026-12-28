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
    end(){}
  };
  await admin(req,res,action);
  return res;
}
async function login(){
  const res=await post('login',undefined,{email:'admin@omegle18.me',password});
  assert.equal(res.status,200);
  assert.match(res.cookie,/HttpOnly; SameSite=Strict; Max-Age=7200; Secure/);
  return res.cookie.split(';')[0];
}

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

test('logout revokes one session and password changes revoke all',async()=>{
  const a=await login(), b=await login(), c=await login();
  assert.equal((await post('logout',a)).status,200);
  assert.equal((await post('activity',a,{age:0})).status,401);
  assert.equal((await post('connections',b)).status,200);
  assert.equal((await post('change',b,{password,newPassword:password+'x'})).status,200);
  for(const cookie of [b,c]) assert.equal((await post('connections',cookie)).status,401);
});
