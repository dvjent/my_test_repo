// Only selected fields leave the device. Photos never enter an account request.
const $=id=>document.getElementById(id);
const prefKeys=['hello.videoLayout','hello.darkMode','hello.matchPreferences.v1'];
const animals=['Owl','Fox','Bear','Cat'];
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const action=(id,label,primary=false)=>`<button type="button" id="claim-${id}" class="${primary?'primary':''}">${label}</button>`;
const pick=(id,label,checked)=>`<label class="claim-pick"><input id="claim-${id}" type="checkbox" ${checked?'checked':''}>${label}</label>`;
let googleScript;
function loadGoogle(){
  if(!googleScript) googleScript=new Promise((resolve,reject)=>{
    const tag=document.createElement('script');
    tag.referrerPolicy='strict-origin-when-cross-origin';
    tag.src='https://accounts.google.com/gsi/client';
    tag.onload=resolve;
    tag.onerror=()=>{googleScript=null;reject(Error('Google sign-in could not load. Try again later.'))};
    document.head.append(tag);
  });
  return googleScript;
}
function preferences(){
  return Object.fromEntries(prefKeys.map(k=>[k,localStorage.getItem(k)]).filter(([,v])=>v!=null));
}
function transfer(data,choices){
  const clean=({key,name,time,ticket,alias,memo})=>({key,name,time,ticket,...(choices.saved?{alias,memo}:{})});
  const book={};
  if(choices.saved) book.saved=Object.fromEntries(Object.values(data.saved).map(r=>[r.key,clean(r)]));
  if(choices.recent){book.enabled=data.enabled;book.recent=data.recent.map(clean)}
  if(choices.prefs) book.prefs=preferences();
  return book;
}
function merge(local,remote){
  const previous=new Map([...local.recent,...Object.values(local.saved)].map(r=>[r.key,r]));
  const keepLocal=row=>{
    const old=previous.get(row.key);
    if(old?.photo){row.photo=old.photo;row.photoTime=old.photoTime||old.time}
    if(!remote.saved&&old){row.alias=old.alias;row.memo=old.memo}
    return row;
  };
  if(remote.saved) local.saved=Object.fromEntries(Object.values(remote.saved).map(r=>[r.key,keepLocal(r)]));
  if(remote.recent){local.enabled=remote.enabled;local.recent=remote.recent.map(keepLocal)}
  return local;
}
export function pet(i){
 const [bg,fur]=[['#d5c8ff','#7457d9'],['#ffe1c6','#f2894b'],['#cbf1e6','#269a84'],['#ffd4e6','#d66696']][i]
 return `<svg class="pet" viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="40" fill="${bg}"/><g fill="${fur}">${i===2?'<circle cx="21" cy="25" r="12"/><circle cx="59" cy="25" r="12"/>':'<path d="M14 41L13 12L35 25H45L67 12L66 41Z"/>'}<ellipse cx="40" cy="44" rx="29" ry="26"/></g><g fill="#fff9ef"><circle cx="28" cy="40" r="14"/><circle cx="52" cy="40" r="14"/>${i?'<ellipse cx="40" cy="50" rx="16" ry="11"/>':''}</g><g fill="#251f43"><ellipse cx="29" cy="40" rx="4" ry="5"/><ellipse cx="51" cy="40" rx="4" ry="5"/></g><path d="M34 47Q40 44 46 47L40 55Z" fill="${i?'#342345':'#ffba43'}"/><path d="M9 15l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM68 51l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="white"/></svg>`
}
export function showProfile(el,name,p){
  el.hidden=!p;
  if(!p){el.replaceChildren();return}
  el.innerHTML=`<div class="claim-head">${pet(p.pet)}<div><b>${escape(p.display||name)}</b><small>@${escape(name)}</small></div></div>
    <div>${escape(p.bio)}</div><small>${p.tags.map(escape).join(' · ')}</small>`;
}
export function claim(identity,read,write,social,sync){
  const dialog=$('claim-dialog'),content=$('claim-content'),error=$('claim-error');
  const signed=!!identity.profile;
  const panel=$('claim-access');
  panel.hidden=!signed&&!identity.claims;
  if(panel.hidden) return;
  let revision,cloud,last,queue=false,busy=false,generation=0,username=identity.name,delay;
  const fail=e=>{(dialog.open?error:$('book-error')).textContent=e.message||'Please try again.'};
  async function api(op,data={}){
    const res=await fetch('/account',{method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Guest':identity.scope},body:JSON.stringify({op,...data})});
    const result=await res.json().catch(()=>({}));
    if(!res.ok) throw Error(result.error||'Session unavailable. Reload the page and try again.');
    return result;
  }
  async function save(){
    if(!cloud||busy) return;
    busy=true;
    try{
      do{
        queue=false;
        const book=transfer(read(),cloud),encoded=JSON.stringify(book);
        if(encoded===last) continue;
        revision=(await api('sync',{book,version:revision})).version;
        last=encoded;
      }while(queue);
    }catch(e){fail(e)}
    finally{busy=false}
  }
  function changed(){
    if(!cloud) return;
    queue=true;
    save();
  }
  function screen(title,html){
    generation++;
    error.textContent='';
    $('claim-title').textContent=title;
    content.innerHTML=html;
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }
  function on(id,fn){
    const button=$('claim-'+id);
    button.onclick=async()=>{
      button.disabled=true;error.textContent='';
      try{await fn()}catch(e){fail(e)}finally{button.disabled=false}
    };
  }
  $('claim-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{generation++;content.replaceChildren();clearTimeout(delay)};
  function choose(){
    screen('Make it yours',`<div class="claim-head">${pet(0)}<div>Keep your friends and conversations when you switch devices.</div></div>
      <label>Username<input id="claim-name" maxlength="20" autocomplete="off" spellcheck="false" value="${escape(username)}"></label>
      <small id="available" role="status"></small>
      <small>Your Google name and email stay private. Google sign-in does not verify age.</small>
      ${action('google','Continue with Google',true)}${action('guest','Continue as guest')}`);
    const field=$('claim-name'),status=$('available'),button=$('claim-google');
    field.oninput=()=>{
      clearTimeout(delay);
      username=field.value.trim();
      const name=username;
      button.disabled=true;
      if(!/^[a-zA-Z][a-zA-Z0-9_]{2,19}$/.test(name)){
        status.textContent='Start with a letter. Use 3–20 letters, numbers or underscores.';return;
      }
      status.textContent='Checking availability…';
      delay=setTimeout(async()=>{
        try{
          const {available}=await api('available',{name});
          if(name!==username) return;
          status.textContent=available?'✓ Available':'Unavailable. Try another name.';
          button.disabled=!available;
        }catch(e){status.textContent=e.message}
      },300);
    };
    field.oninput();
    on('google',()=>google(false));
    on('guest',()=>dialog.close());
  }
  async function google(returning){
    screen('Sign in with Google',`<p>${returning?'Use the Google account you linked previously.':'Claim @'+escape(username)+' using your Google account.'}</p>
      <div id="google-button">Loading Google…</div><small>Only a private account identifier links your profile. We do not publish your Google details.</small>${action('cancel','Cancel')}`);
    on('cancel',()=>dialog.close());
    const here=generation;
    const {nonce,clientId}=await api('begin');
    await loadGoogle();
    if(here!==generation) return;
    const target=$('google-button');
    target.replaceChildren();
    const gis=window.google.accounts.id;
    gis.initialize({client_id:clientId,nonce,auto_select:false,callback:async({credential})=>{
      if(here!==generation) return;
      try{
        const result=await api('verify',{credential,challenge:nonce});
        if(here!==generation) return;
        if(result.returning){
          screen('Welcome back',`<p>Open your existing account? This guest’s conversations will stay separate. Signing in reloads the page and ends any active chat.</p>${action('return','Sign in',true)}${action('cancel','Cancel')}`);
          on('return',()=>finish(result.proof,null));
          on('cancel',()=>dialog.close());
        }else if(returning){
          screen('No linked profile',`<p>This Google account has no profile yet. Try a different account or claim your guest name.</p>${action('retry','Try another account',true)}${action('new','Claim your name')}`);
          on('retry',()=>google(true));on('new',choose);
        }else migrate(result.proof);
      }catch(e){fail(e)}
    }});
    gis.renderButton(target,{type:'standard',size:'large',theme:'outline',width:Math.min(330,target.clientWidth)});
  }
  function migrate(proof){
    const data=read();
    screen('Bring your connections',`<b>@${escape(username)}</b>
      <p>Keep your friends, messages, calls, blocks and privacy settings. Messages and calls keep their 30-day limits.</p>
      ${pick('saved','Saved connections ('+Object.keys(data.saved).length+'), nicknames & notes',true)}
      ${pick('recent','Recent connections ('+data.recent.length+') · 7 days',true)}
      ${pick('prefs','Theme, layout and matching filters',true)}
      <small>Selected data syncs to your account. Unchecked items and snapshots stay on this device. Continuing reloads the page and ends any active chat.</small>
      ${action('transfer','Claim & transfer',true)}${action('cancel','Cancel and stay a guest')}`);
    on('transfer',()=>finish(proof,transfer(read(),Object.fromEntries(['saved','recent','prefs'].map(k=>[k,$('claim-'+k).checked])))));
    on('cancel',()=>dialog.close());
  }
  async function finish(challenge,book){
    const result=await api('finish',{challenge,name:username,book});
    try{
      if(!book&&result.book.prefs) for(const key of prefKeys){
        const v=result.book.prefs[key];
        if(v==null) localStorage.removeItem(key);
        else localStorage.setItem(key,v);
      }
      sessionStorage.setItem('hello.profile.open',book?'create':'return');
    }finally{reload()}
  }
  function reload(){
    try{localStorage.setItem('hello.account.changed',crypto.randomUUID())}finally{location.reload()}
  }
  window.addEventListener('storage',e=>{if(e.key==='hello.account.changed') location.reload()});
  function preview(){
    screen('Your profile',`<small>Visible to mutual friends</small><div id="own-profile"></div>
      ${action('edit','Edit profile',true)}<small>Private · Account sync</small>
      <div id="sync-summary"></div>${action('logout','Sign out')}`);
    showProfile($('own-profile'),identity.name,identity.profile);
    const summary=$('sync-summary');
    summary.textContent=cloud?[cloud.saved&&'Saved',cloud.recent&&'Recent',cloud.prefs&&'Preferences'].filter(Boolean).join(' · ')||'Local items only':'Sync unavailable';
    on('edit',edit);
    on('logout',async()=>{
      if(!confirm('Sign out on this device? This ends any active chat.')) return;
      await api('logout');
      try{
        window.google?.accounts.id.disableAutoSelect();
        localStorage.removeItem('hello.inbox.'+identity.scope);
        // Keep only device-only categories and local thumbnails for the next sign-in.
        const data=read();
        if(cloud?.saved) for(const [key,row] of Object.entries(data.saved)){
          if(!row.photo) delete data.saved[key];
          else data.saved[key]={key,photo:row.photo,time:row.time};
        }
        if(cloud?.recent) data.recent=data.recent.filter(r=>r.photo).map(({key,time,photo,photoTime})=>({key,time,photo,photoTime}));
        localStorage.setItem('hello.localOnly.'+identity.scope,JSON.stringify(data));
        localStorage.removeItem('hello.contacts.'+identity.scope);
        if(cloud?.prefs) for(const key of prefKeys) localStorage.removeItem(key);
      }finally{reload()}
    });
  }
  function edit(){
    const p=identity.profile;
    let avatar=p.pet;
    const tags=new Set(p.tags);
    screen('Your profile',`<small>@${escape(identity.name)} · Choose an avatar</small>
      <div class="claim-row">${animals.map((a,i)=>`<button type="button" class="claim-avatar" aria-label="${a}" aria-pressed="${avatar===i}">${pet(i)}</button>`).join('')}</div>
      <label>Display name<input id="claim-display" maxlength="30" autocomplete="off" placeholder="${escape(identity.name)}"></label>
      <label>About me<textarea id="claim-bio" rows="2" maxlength="120" placeholder="What do you enjoy?"></textarea></label>
      <div class="claim-row">${['Music','Travel','Gaming','Art','Sports'].map(t=>`<button class="claim-tag" aria-pressed="${tags.has(t)}">${t}</button>`).join('')}</div>
      ${pick('online','Show friends when I’m online',social()?.visible??identity.online)}
      ${action('save','Save profile',true)}${action('skip','Skip for now')}`);
    $('claim-display').value=p.display;
    $('claim-bio').value=p.bio;
    const buttons=content.querySelectorAll('.claim-avatar');
    buttons.forEach((button,i)=>button.onclick=()=>{
      avatar=i;buttons.forEach(b=>b.setAttribute('aria-pressed',b===button));
    });
    for(const button of content.querySelectorAll('.claim-tag')) button.onclick=()=>{
      const t=button.textContent;
      if(tags.has(t)) tags.delete(t);else tags.add(t);
      button.setAttribute('aria-pressed',tags.has(t));
    };
    on('save',async()=>{
      const profile={display:$('claim-display').value,bio:$('claim-bio').value,pet:avatar,tags:[...tags]};
      identity.profile=(await api('profile',{profile,online:$('claim-online').checked})).profile;
      sync();preview();
    });
    on('skip',preview);
  }
  if(signed){
    panel.innerHTML=action('profile','My profile');
    on('profile',preview);
    api('book').then(({book,version})=>{
      revision=version;
      const localKey='hello.localOnly.'+identity.scope;
      const data=merge(JSON.parse(localStorage.getItem(localKey))||read(),book);
      if(!write(data)) return;
      localStorage.removeItem(localKey);
      cloud=book;
      last=JSON.stringify(transfer(data,cloud));
      if(book.saved) $('contact-note').textContent='Your private saves sync to your account. Snapshots stay on this device.';
      const start=sessionStorage.getItem('hello.profile.open');
      sessionStorage.removeItem('hello.profile.open');
      if(start){$('open-book').click();if(start==='create')edit();else preview()}
    }).catch(fail);
    window.addEventListener('change',()=>{
      if(cloud?.prefs) setTimeout(changed,0);
    });
    window.addEventListener('click',e=>{
      if(cloud?.prefs&&e.target.closest('[data-layout],.theme-switch,#reset-filters')) setTimeout(changed,0);
    });
  }else{
    panel.innerHTML=action('start','Claim your name',true)+action('signin','Sign in');
    on('start',choose);on('signin',()=>google(true));
  }
  return changed;
}
