// Keep photos out of ordinary account data. Only send verified, eligible batches.
const photoPath=id=>'/account-photo/'+id;
function rowsFor(data,book){
  return [...(book.saved?Object.values(data.saved):[]),...(book.recent?data.recent:[])];
}
function applyPhotos(data,book,photos,active){
  const refs=new Map(photos.map(p=>[p.contact,p]));
  for(const row of rowsFor(data,book)){
    const p=refs.get(row.key);
    if(row.photo?.startsWith('/account-photo/')) delete row.photo;
    if(active&&row.synced&&row.synced!==p?.id) delete row.photo;
    if(!p||!row.photo) delete row.synced;
    if(p&&!row.photo&&(book.saved&&data.saved[row.key]===row||p.taken>Date.now()-604800000)){
      row.photo=photoPath(p.id);
      row.photoTime=p.taken;
    }
  }
  return data;
}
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
export function transfer(data,choices){
  const clean=({key,name,time,ticket,alias,memo})=>({key,name,time,ticket,...(choices.saved?{alias,memo}:{})});
  const book={};
  if(choices.saved) book.saved=Object.fromEntries(Object.values(data.saved).map(r=>[r.key,clean(r)]));
  if(choices.recent){book.enabled=data.enabled;book.recent=data.recent.map(clean)}
  if(choices.prefs) book.prefs=preferences();
  return book;
}
export function merge(local,remote){
  // Saved and Recent can have different photos and retention periods.
  const recent=new Map(local.recent.map(r=>[r.key,r]));
  const keepLocal=(row,old)=>{
    const copy={...row};
    if(old?.photo){if(old.synced) copy.synced=old.synced;copy.photo=old.photo;copy.photoTime=old.photoTime??old.time}
    return copy;
  };
  if(remote.saved) local.saved=Object.fromEntries(Object.values(remote.saved).map(r=>[r.key,keepLocal(r,local.saved[r.key])]));
  if(remote.recent){
    local.enabled=remote.enabled;
    local.recent=remote.recent.map(r=>{
      const copy=keepLocal(r,recent.get(r.key));
      const old=local.saved[r.key]||recent.get(r.key);
      if(!remote.saved&&old){copy.alias=old.alias;copy.memo=old.memo}
      return copy;
    });
  }
  return local;
}
export function pet(i){
 const [bg,fur]=[['#d5c8ff','#7457d9'],['#ffe1c6','#f2894b'],['#cbf1e6','#269a84'],['#ffd4e6','#d66696']][i]
 return `<svg class="pet" viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="40" fill="${bg}"/><g fill="${fur}">${i===2?'<circle cx="21" cy="25" r="12"/><circle cx="59" cy="25" r="12"/>':'<path d="M14 41L13 12L35 25H45L67 12L66 41Z"/>'}<ellipse cx="40" cy="44" rx="29" ry="26"/></g><g fill="#fff9ef"><circle cx="28" cy="40" r="14"/><circle cx="52" cy="40" r="14"/>${i?'<ellipse cx="40" cy="50" rx="16" ry="11"/>':''}</g><g fill="#251f43"><ellipse cx="29" cy="40" rx="4" ry="5"/><ellipse cx="51" cy="40" rx="4" ry="5"/></g><path d="M34 47Q40 44 46 47L40 55Z" fill="${i?'#342345':'#ffba43'}"/><path d="M9 15l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM68 51l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="white"/></svg>`
}
export function profileAvatar(p){
  return /^[a-f0-9]{64}$/.test(p?.selfie)?'<img class="pet" alt="" src="/profile-photo/'+p.selfie+'">':pet(p?.pet??0);
}
export function showProfile(el,name,p){
  el.hidden=!p;
  if(!p){el.replaceChildren();return}
  el.innerHTML=`<div class="claim-head">${profileAvatar(p)}<div><b>${escape(p.display||name)}</b><small>@${escape(name)}</small></div></div>
    <div>${escape(p.bio)}</div><small>${p.tags.map(escape).join(' · ')}</small>`;
}
export function claim(identity,read,write,social,sync){
  const dialog=$('claim-dialog'),content=$('claim-content'),error=$('claim-error');
  const signed=!!identity.profile;
  const panel=$('claim-access');
  updateIdentity();
  panel.hidden=signed||!identity.claims;
  if(!signed&&!identity.claims) return;
  let revision,cloud,last,queue=false,busy=false,generation=0,username=identity.name,delay;
  const fail=e=>{(dialog.open?error:!$('account-menu').hidden?$('account-error'):$('book-error')).textContent=e.message||'Please try again.'};
  async function api(op,data={}){
    const res=await fetch('/account',{method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Guest':identity.scope,...(op==='finish'?{'X-Snapshot-Terms':'history-v1'}:{})},body:JSON.stringify({op,...data})});
    const result=await res.json().catch(()=>({}));
    if(!res.ok) throw Error(result.error||'Session unavailable. Reload the page and try again.');
    return result;
  }
  let enabled=false,photos=[];
  const attempted=new Map();
  async function upload(rows){
    const items=new Map();
    for(const row of rows){
      const current=photos.find(p=>p.contact===row.key);
      if(current&&(row.synced===current.id||current.taken>=(row.photoTime??row.time))) continue;
      if(!row.photo?.startsWith('data:image/jpeg;base64,')||attempted.get(row.key)===row.photo) continue;
      const taken=row.photoTime??row.time;
      if(!items.has(row.key)||items.get(row.key).taken<taken) items.set(row.key,{key:row.key,taken,photo:row.photo});
    }
    if(!items.size) return;
    // Permission is checked before sending bytes and again when storing them.
    const {allowed}=await api('eligible',{version:revision,items:Array.from(items.keys(),key=>({key}))});
    for(const item of items.values()) attempted.set(item.key,item.photo);
    while(allowed.length){
      if(queue) {attempted.clear();return}
      const batch=allowed.splice(0,16).map(key=>items.get(key));
      const result=await api('photos',{version:revision,items:batch});
      revision=result.version;
      const latest=read();
      for(const ref of result.allowed){
        for(const row of rowsFor(latest,cloud)){
          if(row.key===ref.contact&&row.photo===items.get(row.key).photo) row.synced=ref.id;
        }
        photos=photos.filter(p=>p.contact!==ref.contact);
        photos.push(ref);
      }
      if(result.allowed.length) write(latest,true);
    }
  }
  async function save(){
    if(!cloud||busy) return;
    busy=true;
    try{
      do{
        queue=false;
        const data=read(),book=transfer(data,cloud),encoded=JSON.stringify(book);
        const rows=rowsFor(data,book);
        const present=new Set(rows.filter(r=>r.photo).map(r=>r.key));
        const remove=photos.filter(p=>!present.has(p.contact)).map(p=>p.id);
        if(encoded!==last||remove.length){
          const result=await api('sync',{book,version:revision,remove});
          revision=result.version;
          photos=result.photos;
          enabled=result.enabled;
          last=encoded;
        }
        if(enabled&&!queue) await upload(rows);
      }while(queue);
    }catch(e){attempted.clear();fail(e)}
    finally{busy=false}
  }
  function changed(){
    if(!cloud) return;
    queue=true;
    save();
  }
  function screen(title,html){
    releaseCamera();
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
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && $('selfie-video')?.srcObject) $('claim-cancel-photo').click();
  });
  window.addEventListener('pagehide',()=>releaseCamera());
  dialog.onclose=()=>{releaseCamera();generation++;content.replaceChildren();clearTimeout(delay)};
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
          screen('Welcome back',`<p>Open your existing account? This guest’s conversations will stay separate. The snapshot terms you accepted also apply to this account. Signing in reloads the page and ends any active chat.</p>${action('return','Sign in',true)}${action('cancel','Cancel')}`);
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
    screen('Claim your name',`<b>@${escape(username)}</b>
      <p>Your account will keep your friends, messages, calls, blocks, privacy settings, saved connections, nicknames, notes, recent history, eligible snapshots and preferences.</p>
      <small>Recent lasts 7 days. Messages and calls last 30 days. Continuing reloads the page and ends any active chat.</small>
      ${action('transfer','Claim my name',true)}${action('cancel','Cancel and stay a guest')}`);
    on('transfer',()=>finish(proof,transfer(read(),{saved:true,recent:true,prefs:true})));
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
      ${action('edit','Edit profile',true)}`);
    showProfile($('own-profile'),identity.name,identity.profile);
    on('edit',edit);

  }
  async function logout(){
      if(busy) throw Error('Sync in progress. Try again in a moment.');
      if(!confirm('Sign out on this device? This ends any active chat.')) return;
      await api('logout');
      try{
        window.google?.accounts.id.disableAutoSelect();
        localStorage.removeItem('hello.inbox.'+identity.scope);
        // Keep only device-only categories and local thumbnails for the next sign-in.
        const data=read();
        if(cloud?.saved) for(const [key,row] of Object.entries(data.saved)){
          if(!row.photo) delete data.saved[key];
          else data.saved[key]={key,photo:row.photo,time:row.time,photoTime:row.photoTime,synced:row.synced};
        }
        if(cloud?.recent) data.recent=data.recent.filter(r=>r.photo).map(({key,time,photo,photoTime,synced})=>({key,time,photo,photoTime,synced}));
        localStorage.setItem('hello.localOnly.'+identity.scope,JSON.stringify(data));
        localStorage.removeItem('hello.contacts.'+identity.scope);
        if(cloud?.prefs) for(const key of prefKeys) localStorage.removeItem(key);
      }finally{reload()}
  }
  let releaseCamera=()=>{};
  function selfieEditor(p,buttons){
    const box=$('selfie-box'),view=$('selfie-video'),still=$('selfie-still'),hint=$('selfie-hint');
    let owned,version=0,change,frame;
    function stop(){
      version++;
      owned?.getTracks().forEach(t=>t.stop());
      owned=null;
      view.srcObject=null;
    }
    releaseCamera=stop;
    function draw(){
      const has=change===undefined?!!p.selfie:!!change;
      $('selfie-draft').innerHTML=change?'<img alt="" class="pet" src="'+change+'">':
        has?profileAvatar(p):pet(buttons.findIndex(b=>b.getAttribute('aria-pressed')==='true'));
      $('claim-remove-photo').hidden=!has;
      $('claim-selfie').textContent=has?'Retake selfie':'Take a selfie';
    }
    function close(){
      stop();
      frame=null;
      still.removeAttribute('src');
      box.hidden=true;
      $('edit-fields').hidden=false;
      $('claim-selfie').focus();
    }
    async function start(){
      stop();
      const id=version;
      $('edit-fields').hidden=true;
      box.hidden=false;
      dialog.scrollTop=0;
      still.hidden=$('claim-retake').hidden=$('claim-use').hidden=true;
      view.hidden=$('claim-capture').hidden=false;
      $('claim-capture').disabled=true;
      hint.textContent='Starting camera…';
      try{
        // Reuse the local track without changing the current call or opening a microphone.
        const track=[$('local'),$('preview-feed')].flatMap(video=>video.srcObject?.getVideoTracks()||[])
          .find(t=>t.readyState==='live'&&t.enabled&&!t.muted);
        if(track) view.srcObject=new MediaStream([track]);
        else{
          const feed=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user'}});
          if(version!==id||!dialog.open||document.hidden){feed.getTracks().forEach(t=>t.stop());return}
          owned=feed;
          view.srcObject=feed;
        }
        await view.play();
        if(version!==id) return;
        hint.textContent='Center your face in the circle.';
        $('claim-capture').disabled=false;
        $('claim-capture').focus();
      }catch{
        if(id!==version) return;
        stop();
        hint.textContent='Camera unavailable. Check browser permissions or choose an avatar.';
        $('claim-capture').hidden=true;
        $('claim-retake').hidden=false;
      }
    }
    $('claim-selfie').onclick=start;
    $('claim-capture').onclick=()=>{
      const track=view.srcObject?.getVideoTracks()[0];
      const w=view.videoWidth,h=view.videoHeight,n=Math.min(w,h);
      if(!n||view.readyState<2||!track?.enabled||track.muted||track.readyState!=='live'){
        hint.textContent='No video yet. Try again or cancel.';return;
      }
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=96;
      const ctx=canvas.getContext('2d');
      ctx.translate(96,0);ctx.scale(-1,1);
      ctx.drawImage(view,(w-n)/2,(h-n)/2,n,n,0,0,96,96);
      frame=canvas.toDataURL('image/jpeg',.85);
      stop();
      still.src=frame;
      view.hidden=$('claim-capture').hidden=true;
      still.hidden=$('claim-retake').hidden=$('claim-use').hidden=false;
      hint.textContent='Only mutual friends can see your saved profile photo.';
      $('claim-use').focus();
    };
    $('claim-retake').onclick=start;
    $('claim-cancel-photo').onclick=close;
    $('claim-use').onclick=()=>{
      change=frame;
      buttons.forEach(b=>b.setAttribute('aria-pressed','false'));
      draw();close();
    };
    $('claim-remove-photo').onclick=()=>{
      if(!buttons.some(b=>b.getAttribute('aria-pressed')==='true')) buttons[p.pet].setAttribute('aria-pressed','true');
      change=null;draw();
    };
    draw();
    return {
      value:()=>change,
      selectPet(){change=null;draw()}
    };
  }
  function updateIdentity(){
    const p=identity.profile;
    $('account-id').innerHTML=profileAvatar(p)+'<div><b>'+escape(p?.display||identity.name)+'</b><small>'+
      (p?'@'+escape(identity.name):'Guest')+'</small></div>';
    if(p) $('account-avatar').innerHTML=profileAvatar(p);
  }
  function edit(){
    const p=identity.profile;
    let avatar=p.pet;
    const tags=new Set(p.tags);
    screen('Edit profile',`<section id="selfie-box" hidden>
      <div class="lens"><video id="selfie-video" autoplay muted playsinline></video><img id="selfie-still" alt="Selfie preview" hidden></div>
      <small id="selfie-hint" role="status"></small>
      <div class="claim-row">${action('capture','Capture selfie',true)}${action('retake','Retake')}${action('use','Use photo',true)}</div>
      ${action('cancel-photo','Cancel')}</section>
      <section id="edit-fields"><small>@${escape(identity.name)} · Visible to mutual friends</small>
      <div class="claim-row"><div id="selfie-draft"></div>${action('selfie','Take a selfie')}${action('remove-photo','Remove photo')}</div>
      <div class="claim-row">${animals.map((a,i)=>`<button type="button" class="claim-avatar" aria-label="${a}" aria-pressed="${!p.selfie&&avatar===i}">${pet(i)}</button>`).join('')}</div>
      <label>Display name<input id="claim-display" maxlength="30" autocomplete="off" placeholder="${escape(identity.name)}"></label>
      <label>About me<textarea id="claim-bio" rows="2" maxlength="120" placeholder="What do you enjoy?"></textarea></label>
      <div class="claim-row">${['Music','Travel','Gaming','Art','Sports'].map(t=>`<button class="claim-tag" aria-pressed="${tags.has(t)}">${t}</button>`).join('')}</div>
      ${pick('online','Show friends when I’m online',social()?.visible??identity.online)}
      ${action('save','Save profile',true)}${action('skip','Cancel')}</section>`);
    $('claim-online').onchange=e=>e.target.dataset.edited='yes';
    $('claim-display').value=p.display;
    $('claim-bio').value=p.bio;
    const buttons=[...content.querySelectorAll('.claim-avatar')];
    const selfie=selfieEditor(p,buttons);
    buttons.forEach((button,i)=>button.onclick=()=>{
      avatar=i;buttons.forEach(b=>b.setAttribute('aria-pressed',b===button));
      selfie.selectPet();
    });
    for(const button of content.querySelectorAll('.claim-tag')) button.onclick=()=>{
      const t=button.textContent;
      if(tags.has(t)) tags.delete(t);else tags.add(t);
      button.setAttribute('aria-pressed',tags.has(t));
    };
    on('save',async()=>{
      const profile={display:$('claim-display').value,bio:$('claim-bio').value,pet:avatar,tags:[...tags],selfie:selfie.value()};
      const visibility=$('claim-online');
      const online=visibility.dataset.edited?visibility.checked:undefined;
      identity.profile=(await api('profile',{profile,online})).profile;
      updateIdentity();sync();if(dialog.open) preview();
    });
    on('skip',preview);
  }
  if(signed){
    on('signout',logout);
    on('profile',preview);
    api('book').then(({book,version,photos:refs,enabled:active})=>{
      enabled=active;
      photos=refs;
      revision=version;
      const localKey='hello.localOnly.'+identity.scope;
      const data=merge(JSON.parse(localStorage.getItem(localKey))||read(),book);
      applyPhotos(data,book,photos,active);
      if(!write(data)) return;
      localStorage.removeItem(localKey);
      cloud=book;
      last=JSON.stringify(transfer(data,cloud));
      if(book.saved) $('contact-note').textContent='Your partner won’t see your edits or receive a notification.';
      if(enabled) save();
      const start=sessionStorage.getItem('hello.profile.open');
      sessionStorage.removeItem('hello.profile.open');
      if(start){if(start==='create')edit();else preview()}
    }).catch(fail);
    // Recheck pending images after a partner grants permission or connectivity returns.
    function retryPhotos(){
      if(!enabled||busy||document.hidden||!navigator.onLine) return;
      attempted.clear();
      save();
    }
    window.addEventListener('online',retryPhotos);
    document.addEventListener('visibilitychange',retryPhotos);
    $('open-book').addEventListener('click',retryPhotos);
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
