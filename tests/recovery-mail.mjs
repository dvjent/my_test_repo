// Preload only in the local recovery test. No network mail or real credentials.
import mail from 'nodemailer';
import {writeFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const now=Date.now;
Date.now=()=>now()+(existsSync(process.env.OUTBOX+'.expired')?960000:0);
mail.createTransport=options=>{
  assert.equal(options.requireTLS,true);
  assert.equal(options.secure,false);
  return {async sendMail({to,text}){
    assert.equal(to,'admin@omegle18.me');
    const link=text.match(/https:\/\/omegle18\.me\/admin#reset=[a-f0-9]{64}/)[0];
    writeFileSync(process.env.OUTBOX,link,{flag:'wx',mode:0o600});
  }};
};
