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
  assert.equal(g.read('a').items[0].online,false);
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
