import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreMatch,recentPairs,waitHistory} from '../matching.js';

const peer=(options={})=>({topics:[],languages:[],destinations:[],queuedAt:0,queued:true,...options});
test('mutual topic overlap, language, country and neutral searches',()=>{
  const a=peer({topics:['music','travel'],languages:['en'],country:'GB',destinations:['US']});
  const b=peer({topics:['travel','music'],languages:['en'],country:'US',destinations:['GB']});
  assert.equal(scoreMatch(a,b,2,'en'),100);
  assert.equal(scoreMatch(a,b,1,'en'),scoreMatch(b,a,1,'en'));
  assert.ok(scoreMatch(a,b,1,'en')<100);
  assert.ok(scoreMatch(a,b,1,'en')>scoreMatch(a,b,1,''));
  assert.equal(scoreMatch(peer(),peer(),0,''),null);
});
test('history is symmetric, expires and refreshes on repeat',()=>{
  const h=recentPairs();
  h.remember('a','b',0);
  assert.ok(h.has('b','a',1));
  assert.ok(!h.has('a','c',1));
  h.remember('b','a',1000);
  h.prune(600000);
  assert.ok(h.has('a','b',600000));
  assert.ok(!h.has('a','b',601000));
});
test('remaining wait accounts for elapsed time, sparse samples, filters and stale history',()=>{
  const q=waitHistory(),p=peer();
  for(const ms of [1000,4000,12000,14000]) q.record(p,ms,true);
  q.record(peer({queued:false}),1,true);
  const visitor=peer({queuedAt:50000});
  assert.equal(q.estimate(visitor,50000),null);
  for(const ms of [16000,30000,45000]) q.record(p,ms,true);
  assert.equal(q.estimate(visitor,50000),15);
  assert.equal(q.estimate(visitor,60000),10);
  assert.equal(q.estimate(visitor,65000),null);
  assert.equal(q.estimate({...visitor,seeking:'Woman'},50000),null);
  assert.equal(q.estimate(peer({queuedAt:2000000}),2000000),null);
  for(let i=0;i<12;i++) q.record(p,49000,false);
  assert.equal(q.estimate(visitor,50000),null);
});
