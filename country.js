import {readFileSync} from 'node:fs';
import {isIP} from 'node:net';
import ipaddr from 'ipaddr.js';
import {Reader} from 'mmdb-lib';
import {countries} from './topics.js';

const db=new Reader(readFileSync('node_modules/@ip-location-db/geo-whois-asn-country-mmdb/geo-whois-asn-country.mmdb'));

// Nginx overwrites X-Real-IP. The production HTTP port is bound to host loopback.
// Ignore forwarded headers on connections outside loopback and the Docker gateway.
export function detectCountry(req){
  let address=ipaddr.process(req.socket.remoteAddress);
  if(address.range()==='loopback' || address.toString()===(process.env.PROXY_GATEWAY || '172.17.0.1')){
    const real=req.headers['x-real-ip'];
    if(!isIP(real)) return '';
    address=ipaddr.process(real);
  }
  if(address.range()!=='unicast') return '';
  const code=db.get(address.toString())?.country_code;
  return countries.includes(code)?code:'';
}
