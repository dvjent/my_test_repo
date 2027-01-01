import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {friendStore} from '../friends.js';
import {contactKey} from '../guest.js';

function setup(){
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT)');
  const start=()=>friendStore(db,()=>false,()=>false);
  return {db,start,f:start()};
}
test('matched guests only, explicit consent, privacy, restart and removal',()=>{
  const {f,start}=setup();
  const ticket=f.ticket('a','b');
  const send={action:'send',ticket};
  assert.equal(f.change('c',send),false);
  assert.equal(f.change('a',{...send,ticket:ticket.slice(3)}),false);
  f.change('b',{action:'requests',value:false});
  assert.equal(f.change('a',send),false);
  f.change('b',{action:'requests',value:true});
  assert.ok(f.change('a',send));
  const {id}=f.read('a').items[0];
  assert.equal(f.change('b',{action:'send',ticket:f.ticket('b','a')}),false);
  for(const user of ['c','a']) assert.equal(f.change(user,{action:'accept',id}),false);
  assert.equal(f.change('b',{action:'cancel',id}),false);
  assert.ok(f.change('b',{action:'accept',id}));
  const g=start();
  const disconnect=g.subscribe('b',()=>{});
  assert.equal(g.read('a').items[0].online,true);
  g.change('b',{action:'visible',value:false});
  assert.equal(g.read('a').items[0].online,false);
  assert.equal(start().read('b').visible,false);
  g.change('b',{action:'visible',value:true});
  assert.equal(g.read('a').items[0].online,true);
  assert.equal(g.read('a').items[0].key,contactKey('a','b'));
  assert.equal(g.read('c').items.length,0);
  disconnect();
  assert.equal(g.read('a').items[0].online,false);
  assert.ok(g.change('a',{action:'remove',id}));
  assert.equal(g.read('b').items.length,0);
  assert.ok(g.change('a',send));
  assert.equal(g.read('b').items[0].state,'incoming');
  assert.notEqual(g.read('b').items[0].id,id);
});
test('cancel, decline, expiry, rate limits, bans and blocks',()=>{
  const {db,f}=setup();
  for(const action of ['cancel','decline','expire','block']){
    const send={action:'send',ticket:f.ticket('a',action)};
    assert.ok(f.change('a',send));
    const {id}=f.read(action).items[0];
    if(action==='expire'){
      db.exec('UPDATE friendships SET changed=0');
    }else if(action==='block') f.remove('a',action);
    else assert.ok(f.change(action==='cancel'?'a':action,{action,id}));
    assert.equal(f.change(action,{action:'accept',id}),false);
    assert.equal(f.read('a').items.length,0);
    if(action==='decline'||action==='cancel'){
      assert.ok(f.change('a',send));
      assert.ok(f.change('a',{action:'cancel',id:f.read('a').items[0].id}));
    }
  }
  for(let i=0;i<11;i++) assert.equal(f.change('s',{action:'send',ticket:f.ticket('s','n'+i)}),i<10);
  const restricted=friendStore(db,(_,to)=>to==='blocked',u=>u==='banned');
  for(const user of ['blocked','banned']) assert.equal(restricted.change('z',{action:'send',ticket:f.ticket('z',user)}),false);
});

test('snapshot opt-out persists independently of online and request preferences',()=>{
  const {f,start}=setup();
  assert.equal(f.read('b').snapshots,true);
  assert.equal(f.change('b',{action:'snapshots',value:'false'}),false);
  assert.ok(f.change('b',{action:'snapshots',value:false}));
  const g=start();
  g.change('b',{action:'visible',value:true});
  assert.equal(g.allowsSnapshot('b'),false);
  assert.equal(g.allowsSnapshot('a'),true);
  assert.equal(g.read('b').snapshots,false);
  assert.ok(g.change('b',{action:'snapshots',value:true}));
  assert.equal(g.allowsSnapshot('b'),true);
  assert.equal(g.read('b').visible,true);
});

test('send conflicts expose actionable limits without revealing blocks or accepting requests',()=>{
  const {f,db}=setup();
  const send={action:'send',ticket:f.ticket('a','b')};
  function rejected(store,change,reason){
    const result={};
    assert.equal(store.change('a',change,result),false);
    assert.equal(result.reason,reason);
  }
  rejected(f,{action:'send',ticket:'invalid'},'match');
  f.change('b',{action:'requests',value:false});
  rejected(f,send,'unavailable');
  f.change('b',{action:'requests',value:true});
  rejected(friendStore(db,()=>true,()=>false),send,'unavailable');
  assert.ok(f.change('a',send));
  rejected(f,send,'existing');
  assert.equal(f.read('b').items[0].state,'incoming');
  const {id}=f.read('a').items[0];
  assert.ok(f.change('a',{action:'cancel',id}));
  assert.ok(f.change('a',send));
  for(let i=0;i<8;i++) assert.ok(f.change('a',{action:'send',ticket:f.ticket('a','p'+i)}));
  rejected(f,{action:'send',ticket:f.ticket('a','more')},'limit');
  assert.ok(f.read('a').limitUntil>Date.now());
});

test('previously paused matches can request again with a valid ticket',()=>{
  const {db,f,start}=setup();
  const send={action:'send',ticket:f.ticket('a','b')};
  assert.ok(f.change('a',send));
  db.exec("UPDATE friendships SET state='closed'");
  const g=start();
  assert.deepEqual(g.read('a').items,[]);
  assert.ok(g.change('a',send));
  assert.equal(g.read('b').items[0].state,'incoming');
  assert.equal(g.change('a',send),false);
});

function videoFixture(){
  const {f,start}=setup();
  f.change('a',{action:'send',ticket:f.ticket('a','b')});
  const {id}=f.read('b').items[0];
  const send={action:'video-send',id,key:'a'.repeat(36)};
  const invite=(user,data,busy=()=>false)=>f.video.change(user,data,busy);
  assert.equal(invite('a',send),false);
  assert.ok(f.change('b',{action:'accept',id}));
  return {f,start,id,invite,send};
}
test('video invitations require an idle mutual friend and respect persistent opt-out',()=>{
  const {f,start,invite,send}=videoFixture();
  assert.equal(invite('c',send),false);
  assert.equal(invite('a',send,u=>u==='b'),false);
  assert.ok(invite('b',{action:'video-setting',value:false}));
  assert.equal(start().read('b').videoEnabled,false);
  assert.equal(invite('a',send),false);
  assert.ok(invite('b',{action:'video-setting',value:true}));
  assert.ok(invite('a',send));
  assert.equal(f.read('b').video.incoming,true);
  assert.ok(invite('b',{action:'video-setting',value:false}));
  assert.equal(f.read('a').video,null);
  assert.deepEqual(f.read('b').calls,[]);
});
test('both consenting tabs must join once, no third party or replay',()=>{
  const {f,invite,send}=videoFixture();
  assert.ok(invite('a',send));
  const {invite:token}=f.read('a').video;
  const accept={action:'video-accept',invite:token,key:'b'.repeat(36)};
  assert.equal(invite('a',accept),false);
  assert.equal(invite('c',accept),false);
  const join=(user,key)=>f.video.join({user,ws:{readyState:1,once(){}}},{invite:token,key},(a,b)=>paired.push(a.user,b.user));
  const paired=[];
  assert.equal(join('a',send.key),false);
  assert.ok(invite('b',accept));
  assert.equal(invite('b',accept),false);
  assert.equal(join('a',accept.key),false);
  assert.ok(join('a',send.key));
  assert.equal(join('a',send.key),false);
  assert.ok(join('b',accept.key));
  assert.deepEqual(paired,['b','a']);
  assert.equal(join('a',send.key),false);
  assert.equal(f.read('b').video,null);
});
test('decline, expiry, cancellation and removal invalidate invitations',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:2000000000});
  for(const op of ['decline','cancel','expire','remove']){
    const {f,id,invite,send}=videoFixture();
    assert.ok(invite('a',send));
    const v=f.read('b').video;
    assert.equal(v.remaining,60000);
    if(op==='expire') t.mock.timers.tick(60000);
    else if(op==='remove') f.change('a',{action:'remove',id});
    else assert.ok(invite(op==='decline'?'b':'a',{action:'video-close',invite:v.invite}));
    assert.equal(f.read('a').video,null);
    if(op!=='expire') assert.deepEqual(f.read('b').calls,[]);
    assert.equal(invite('b',{action:'video-accept',invite:v.invite,key:'b'.repeat(36)}),false);
  }
});

test('a suspended search resumes exactly once on invitation expiry',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:2000000000});
  const {f,send}=videoFixture();
  let resumed=0;
  assert.ok(f.video.change('a',send,id=>id==='b',()=>()=>resumed++));
  assert.equal(f.read('a').video.priority,false);
  assert.equal(f.read('b').video.priority,true);
  t.mock.timers.tick(59999);
  assert.equal(resumed,0);
  t.mock.timers.tick(1);
  assert.equal(f.read('b').video,null);
  assert.equal(resumed,1);
});

test('expired private invitations survive reload and only the recipient has a missed badge',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:4000000000});
  const {f,start,id,invite,send}=videoFixture();
  assert.ok(invite('a',send));
  t.mock.timers.tick(60000);
  const g=start();
  const [miss]=g.read('b').calls;
  assert.equal(miss.id,id);
  assert.equal(miss.unread,1);
  assert.equal(miss.incoming,1);
  assert.equal(miss.seconds,null);
  assert.equal(g.read('a').calls[0].unread,0);
  assert.deepEqual(g.read('c').calls,[]);
  assert.ok(g.change('b',{action:'calls-read',through:miss.seq}));
  assert.equal(g.read('b').calls[0].unread,0);
  g.completeCall('b',id,Date.now(),72);
  assert.ok(g.change('b',{action:'calls-clear',through:miss.seq}));
  assert.equal(g.read('a').calls.length,2);
  assert.equal(g.read('a').calls[0].incoming,1);
  assert.equal(g.read('b').calls.length,1);
  assert.equal(g.read('b').calls[0].seconds,72);
  assert.equal(g.read('b').calls[0].incoming,0);
  g.remove('a','b');
  assert.deepEqual(g.read('a').calls,[]);
  assert.deepEqual(g.read('b').calls,[]);
  assert.ok(g.change('a',{action:'send',ticket:g.ticket('a','b')}));
  assert.ok(g.change('b',{action:'accept',id:g.read('b').items[0].id}));
  assert.deepEqual(g.read('b').calls,[]);
});

test('private call history has a per-browser cap and expiry',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:4000000000});
  const {f,id}=videoFixture();
  for(let n=1;n<=55;n++) f.completeCall('a',id,Date.now(),n);
  assert.equal(f.read('a').calls.length,50);
  assert.equal(f.read('b').calls.at(-1).seconds,6);
  t.mock.timers.tick(30*86400000);
  assert.deepEqual(f.read('a').calls,[]);
  f.prune();
  assert.deepEqual(f.read('b').calls,[]);
});

test('availability is visible to mutual friends only while connected and respects Invisible',()=>{
  const {f,start,db}=setup();
  f.change('a',{action:'send',ticket:f.ticket('a','b')});
  const disconnect=f.subscribe('b',()=>{});
  const read=()=>f.read('a').items[0];
  assert.equal(read().status,undefined);
  f.change('b',{action:'accept',id:read().id});
  assert.equal(read().status,'Available');
  for(const value of ['Away','Busy','Invisible']){
    assert.ok(f.change('b',{action:'status',value}));
    assert.equal(start().read('b').status,value);
    assert.equal(read().status,value==='Invisible'?undefined:value);
    assert.equal(read().online,value!=='Invisible');
  }
  assert.equal(f.change('b',{action:'status',value:'invalid'}),false);
  assert.equal(f.read('b').visible,false);
  f.change('b',{action:'visible',value:true});
  assert.equal(read().status,'Busy');
  disconnect();
  assert.equal(read().status,undefined);
  db.close();
});
