import {test} from 'node:test';
import assert from 'node:assert/strict';
import {topicPresence} from '../trends.js';

test('count once per browser and expire exactly five minutes after input',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000000});
  const trends=topicPresence(()=>{});
  const close=trends.connect('a'),last=trends.connect('a');
  const update=age=>trends.update('a',{keys:['music','music'],age});
  assert.equal(trends.update('a',{keys:['INVALID KEY'],age:0}),false);
  update(0);
  close();
  t.mock.timers.tick(290000);
  update(10000);
  t.mock.timers.tick(289999);
  assert.deepEqual(trends.ranking(),[['Music',1]]);
  t.mock.timers.tick(1);
  assert.deepEqual(trends.ranking(),[]);
  update(0);
  assert.deepEqual(trends.ranking(),[['Music',1]]);
  last();
  assert.deepEqual(trends.ranking(),[]);
});

test('custom trends, whole phrases, contact filtering and live rule changes',()=>{
  const rules=new Set(['free followers','spam']);
  const trends=topicPresence(()=>{},rules);
  const close=trends.connect('a');
  const update=keys=>assert.equal(trends.update('a',{keys,age:0}),true);
  update(['bird watching','free-followers now','spam','spamalot','sky diving']);
  assert.deepEqual(trends.ranking(),[['bird watching',1],['Sky Diving',1],['spamalot',1]]);
  rules.add('bird');
  assert.equal(trends.ranking().length,2);
  rules.delete('bird');
  assert.equal(trends.ranking().length,3);
  update(['name@example.com','https://example.com','555-123-4567','www.example.org','music']);
  assert.deepEqual(trends.ranking(),[['Music',1]]);
  close();
});

test('personal topic cap applies independently of the public display cap',()=>{
  let cap=0;
  const live=topicPresence(()=>{},new Set(),()=>cap);
  const close=live.connect('browser');
  const keys=Array.from({length:40},(_,i)=>'outdoor hobby '+i);
  assert.equal(live.update('browser',{keys,age:0}),true);
  assert.equal(live.ranking().length,40);
  cap=8;
  assert.equal(live.ranking().length,8);
  assert.equal(live.ranking(3).length,3);
  cap=0;
  assert.equal(live.ranking().length,40);
  close();
});
