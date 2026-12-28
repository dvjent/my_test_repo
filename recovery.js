import mail from 'nodemailer';
import {createHash,randomBytes} from 'node:crypto';

const address='admin@omegle18.me';
export const isAdmin=email=>typeof email==='string' && email.trim().toLowerCase()===address;
const {SMTP_HOST:host,SMTP_USER:user,SMTP_PASS:pass,SMTP_FROM:from=address}=process.env;
delete process.env.SMTP_PASS;
const port=Number(process.env.SMTP_PORT||587);
const tls=process.env.SMTP_SECURE || String(port===465);
const sender=host && user && pass && Number.isInteger(port) && port>0 && port<=65535 &&
  ['true','false'].includes(tls) && mail.createTransport({
  host,port,secure:tls==='true',requireTLS:true,auth:{user,pass},
  connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,
  disableFileAccess:true,disableUrlAccess:true
});
export const recoveryConfigured=!!sender;
const digest=value=>createHash('sha256').update(value).digest('hex');
const links=new Map();
let requests=[];
export function requestReset(email){
  if(!sender) return 503;
  const now=Date.now();
  requests=requests.filter(t=>now-t<3600000);
  // Only the fixed mailbox can receive mail. Return the same result for
  // unknown addresses and throttled requests. Older unexpired links still work.
  if(!isAdmin(email) || requests.length>=5 || now-requests.at(-1)<60000) return 202;
  requests.push(now);
  for(const [key,expiry] of links) if(expiry<=now) links.delete(key);
  const token=randomBytes(32).toString('hex');
  const key=digest(token);
  links.set(key,now+900000);
  sender.sendMail({
    from,to:address,subject:'Reset your Omegle18 admin password',
    text:'Use this link within 15 minutes to set a new admin password.\n\n'+
      'https://omegle18.me/admin#reset='+token+'\n\nIf you did not request this, ignore this email.'
  }).catch(()=>{
    links.delete(key);
    console.error('Admin reset email delivery failed. Check SMTP settings.');
  });
  return 202;
}
export function validLink(token){
  return typeof token==='string' && /^[a-f0-9]{64}$/.test(token) && links.get(digest(token))>Date.now();
}
export function revokeLinks(){links.clear();}
