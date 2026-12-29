import {readFileSync} from 'node:fs';
import {writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {isIP} from 'node:net';
import ipaddr from 'ipaddr.js';
import {Reader} from 'mmdb-lib';
import {countries} from './topics.js';

const releases='https://github.com/sapics/ip-location-db/releases/download/';
const pinned='de7425ccfdaebff2576050f855079368be869365b1ac87359d783bfbe46804db';
const limit=20*1024*1024;
const day=86400000;
function verified(bytes,hash){
  if(bytes.length>limit || createHash('sha256').update(bytes).digest('hex')!==hash)
    throw Error('Checksum mismatch');
  const db=new Reader(bytes);
  const meta=db.metadata, built=meta.buildEpoch.getTime();
  if(meta.description.en!=='ip-location-db - user-country' || meta.ipVersion!==6 ||
     meta.nodeCount<500000 || meta.searchTreeSize>=bytes.length ||
     !Number.isFinite(built) || built>Date.now()+day ||
     !['8.8.8.8','2001:4860:4860::8888'].every(ip=>countries.includes(db.get(ip)?.country_code)))
    throw Error('Invalid country database');
  return {db,built,hash};
}
let current=verified(readFileSync(new URL('user-country.mmdb',import.meta.url)),pinned);
let nextCheck=null,lastCheck=null,state='Bundled snapshot',busy=false;
export const countryBuild=()=>new Date(current.built).toISOString();

async function download(path,max){
  const res=await fetch(releases+path,{signal:AbortSignal.timeout(60000),cache:'no-store'});
  if(!res.ok || !res.url.startsWith('https://') || Number(res.headers.get('content-length'))>max){
    await res.body?.cancel();
    throw Error('Download failed');
  }
  const chunks=[];
  let size=0;
  for await(const chunk of res.body){
    size+=chunk.length;
    if(size>max) throw Error('Download too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}
export function nextMonth(time){
  const date=new Date(time);
  return Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1,4);
}
export function loadCountryCache(dir){
  try{
    const data=readFileSync(join(dir,'user-country.snapshot'));
    const saved=verified(data.subarray(64),data.toString('ascii',0,64));
    if(saved.built>current.built){
      current=saved;
      state='Verified download';
    }
  }catch(error){
    if(error.code!=='ENOENT') state='Invalid cache · using bundled snapshot';
  }
  nextCheck=nextMonth(current.built);
}
export async function updateCountry(dir){
  if(busy || Date.now()<nextCheck) return;
  busy=true;
  lastCheck=Date.now();
  try{
    const sum=await download('checksum/user-country.mmdb.sha256',512);
    const hash=sum.toString().trim().split(/\s+/)[0];
    if(!/^[a-f0-9]{64}$/.test(hash)) throw Error('Missing checksum');
    if(hash===current.hash){
      state='No newer release · retry tomorrow';
      nextCheck=Date.now()+day;
      return;
    }
    const bytes=await download('latest/user-country.mmdb',limit);
    const latest=verified(bytes,hash);
    if(latest.built<=current.built) throw Error('Older release');
    const file=join(dir,'user-country.snapshot');
    // Keep checksum and bytes in a single file. A crash cannot split the pair.
    await writeFile(file+'.tmp',Buffer.concat([Buffer.from(hash),bytes]),{mode:0o600});
    await rename(file+'.tmp',file);
    current=latest;
    state='Verified download';
    nextCheck=Math.max(nextMonth(current.built),Date.now()+day);
  }catch(error){
    const reason=['Checksum mismatch','Invalid country database','Missing checksum','Older release','Download too large'].includes(error.message)
      ? error.message : 'Update failed';
    state=reason+' · keeping verified database';
    nextCheck=Date.now()+day;
    console.warn('Country refresh deferred',error.name);
  }finally{busy=false}
}
export function scheduleCountryUpdates(dir){
  loadCountryCache(dir);
  const check=()=>void updateCountry(dir);
  check();
  setInterval(check,3600000).unref();
}
function lookup(ip){
  if(typeof ip!=='string' || !isIP(ip) || ip.includes('%')) return {country:'',reason:'Missing or invalid address'};
  const address=ipaddr.process(ip);
  const family=address.kind()==='ipv4'?'IPv4':'IPv6';
  if(address.range()!=='unicast') return {family,country:'',reason:'Non-public address'};
  try{
    const code=current.db.get(address.toString())?.country_code;
    if(countries.includes(code)) return {family,country:code};
  }catch{}
  return {family,country:'',reason:'No country record'};
}
// Only Nginx on loopback or the configured Docker gateway may supply X-Real-IP.
function clientAddress(req){
  const remote=req.socket.remoteAddress;
  if(!isIP(remote)) return {};
  const address=ipaddr.process(remote);
  const trusted=address.range()==='loopback' || address.toString()===(process.env.PROXY_GATEWAY || '172.17.0.1');
  const value=trusted?req.headers['x-real-ip']:remote;
  const ip=typeof value==='string' && isIP(value) && !value.includes('%')?ipaddr.process(value).toString():null;
  return {ip,source:trusted?'Trusted proxy · X-Real-IP':'Direct connection'};
}
export const peerAddress=req=>clientAddress(req).ip;
function resolve(req){
  const {ip,source}=clientAddress(req);
  return {...lookup(ip),source};
}
export const detectCountry=req=>resolve(req).country;
export function countryDiagnostics(req,test){
  return {build:countryBuild(),state:busy?'Checking for updates':state,lastCheck,nextCheck,
    current:resolve(req),test:test?lookup(test):null};
}
