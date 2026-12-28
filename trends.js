import {publicTopics,topicKey,defaultTopicLimit} from './topics.js';

// Compare whole words, ignoring accents and treating punctuation as spaces.
export function ruleKey(value){
  return topicKey(value).normalize('NFKD').replace(/\p{M}/gu,'')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function privateDetails(key){
  return /@|(?:https?\s*:|www\s*\.)|[\p{L}\d-]+\s*\.\s*\p{L}{2,}(?:\b|$)|(?:\d[\s()+.\-]*){7}|\p{Cf}/iu.test(key);
}

export const idleMs=300000;

// The homepage stream owns the lifetime of a browser, independently of matching.
export function topicPresence(changed,restrictions=new Set(),limitForUser=()=>defaultTopicLimit){
  const browsers=new Map();
  function clear(entry){
    clearTimeout(entry.timer);
    if(entry.keys.length){
      entry.keys=[];
      changed();
    }
  }
  function connect(id){
    const entry=browsers.get(id) || {tabs:0,keys:[],last:0};
    browsers.set(id,entry);
    entry.tabs++;
    return ()=>{
      if(--entry.tabs) return;
      browsers.delete(id);
      clear(entry);
    };
  }
  function update(id,{keys,age}){
    if(!Array.isArray(keys) || !keys.every(k=>k && topicKey(k)===k) ||
       !Number.isFinite(age) || age<0 || age>=idleMs) return false;
    const entry=browsers.get(id);
    if(!entry) return false;
    const now=Date.now();
    entry.last=Math.max(entry.last,now-age);
    clearTimeout(entry.timer);
    entry.timer=setTimeout(()=>clear(entry),idleMs-(now-entry.last));
    const next=[...new Set(keys)].slice(0,limitForUser() || Infinity).filter(key=>!privateDetails(key)).sort();
    if(JSON.stringify(next)!==JSON.stringify(entry.keys)){
      entry.keys=next;
      changed();
    }
    return true;
  }
  function ranking(limit=Infinity){
    const counts=new Map();
    for(const {keys} of browsers.values()){
      for(const key of keys.slice(0,limitForUser() || Infinity)){
        const label=publicTopics.get(key) || key;
        counts.set(label,(counts.get(label)||0)+1);
      }
    }
    return [...counts].filter(([label])=>{
      const words=ruleKey(label).split(' ');
      for(let i=0;i<words.length;i++){
        let phrase='';
        for(let j=i;j<words.length;j++){
          phrase+=(phrase?' ':'')+words[j];
          if(restrictions.has(phrase)) return false;
        }
      }
      return true;
    }).sort(([a,n],[b,m])=>m-n || a.localeCompare(b)).slice(0,limit);
  }
  return {connect,update,ranking,reset:()=>{for(const entry of browsers.values()) clear(entry)}};
}
