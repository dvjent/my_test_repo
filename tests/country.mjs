import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {countryBuild,countryDiagnostics,detectCountry,loadCountryCache,nextMonth,updateCountry} from '../country.js';
const req=(remoteAddress,real)=>({socket:{remoteAddress},headers:{'x-real-ip':real}});
const proxy=req('::ffff:172.17.0.1','80.12.0.1');
assert.equal(detectCountry(proxy),'FR');
assert.equal(detectCountry(req('80.128.0.1','80.12.0.1')),'DE');
assert.equal(detectCountry(req('127.0.0.1','2a01:cb00::1')),'FR');
for(const ip of ['192.168.1.1','127.0.0.1','::1','bogus',undefined,'8.8.8.8, 1.1.1.1']){
  assert.equal(detectCountry(req('127.0.0.1',ip)),'');
}
assert(!JSON.stringify(countryDiagnostics(proxy,'80.128.0.1')).includes('80.12.0.1'));
const temp=mkdtempSync(join(tmpdir(),'geo-test-'));
const original=countryBuild();
const realNow=Date.now,realFetch=global.fetch;
try{
  const next=nextMonth(Date.parse(original));
  assert.equal(nextMonth(Date.UTC(2026,11,31)),Date.UTC(2027,0,1,4));
  loadCountryCache(temp);
  let clock=next-1;
  Date.now=()=>clock;
  const data=readFileSync('user-country.mmdb');
  // Bump the MMDB build time in this private fixture only.
  const epoch=Buffer.alloc(4);
  epoch.writeUInt32BE(Date.parse(original)/1000);
  const offset=data.lastIndexOf(epoch);
  assert(offset>data.length-512);
  data.writeUInt32BE(Math.floor(next/1000),offset);
  const hash=createHash('sha256').update(data).digest('hex');
  let valid=false,calls=0;
  global.fetch=async url=>{
    calls++;
    const res=new Response(url.endsWith('.sha256')?(valid?hash:'0'.repeat(64)):data);
    Object.defineProperty(res,'url',{value:url});
    return res;
  };
  await updateCountry(temp);
  assert.equal(calls,0);
  clock=next;
  await updateCountry(temp);
  assert.equal(countryBuild(),original);
  assert.equal(calls,2);
  valid=true;
  clock+=86400000;
  await Promise.all([updateCountry(temp),updateCountry(temp)]);
  assert.equal(calls,4);
  assert.equal(Date.parse(countryBuild()),next);
  const restarted=await import('../country.js?reload');
  restarted.loadCountryCache(temp);
  assert.equal(restarted.countryBuild(),countryBuild());
  assert.equal(restarted.detectCountry(proxy),'FR');
  console.log('Passed proxy, privacy, IPv4/6, monthly rollover, bad checksum, retry, replacement and restart');
}finally{
  global.fetch=realFetch;
  Date.now=realNow;
  rmSync(temp,{recursive:true,force:true});
}
