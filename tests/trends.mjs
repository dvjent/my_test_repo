import {test} from 'node:test';
import assert from 'node:assert/strict';
import {topicPresence} from '../trends.js';

test('count once per browser and expire exactly five minutes after input',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000000});
  const trends=topicPresence(()=>{});
  const close=trends.connect('a'),last=trends.connect('a');
  const update=age=>trends.update('a',{keys:['music','music'],age});
  assert.equal(trends.update('a',{keys:['personal details'],age:0}),false);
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
