import {claim,profileAvatar,showProfile} from './claim.js';
import {thumbnail} from './snapshot.js';
import {inbox} from './inbox.js';
// Local address book. Names can collide, so every lookup uses the pair key.
export function connections(startVideo){
  const $=id=>document.getElementById(id);
  let canCapture,captureVersion=0;
  function avatar(node,row,saved){
    if(row.profile&&(row.profile.selfie||!saved?.photo)){node.innerHTML=profileAvatar(row.profile);return}
    node.textContent=(row.name.match(/[A-Z]/g)||[]).join('');
    if(typeof saved?.photo!=='string' || !(saved.photo.startsWith('data:image/jpeg;base64,')||/^\/account-photo\/[a-f0-9]{64}$/.test(saved.photo))) return;
    const img=new Image();
    img.alt='';
    img.onerror=()=>{if(img.parentNode===node) node.textContent=(row.name.match(/[A-Z]/g)||[]).join('')};
    img.src=saved.photo;
    node.replaceChildren(img);
  }
  const panel=$('book'),pill=$('partner-name'),search=$('book-search');
  let storage,active,timer,editing,fromList,tab='recent',seen;
  let accountChanged;
  let scope,social,busy=false,version=0;
  const unavailable=new Map();
  const relationship=key=>social?.items.find(item=>item.key===key);
  const incoming=()=>social?.items.filter(item=>item.state==='incoming').length||0;
  const mail=inbox({$,sync,startVideo,avatar,saved:()=>read().saved,scope:()=>scope,back:()=>directory(tab),
    name:row=>read().saved[row.key]?.alias||row.name});
  const menu=$('account-menu'),toggle=$('account-toggle');
  const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
  function closeAccount(){
    menu.hidden=true;
    toggle.setAttribute('aria-expanded','false');
  }
  function positionAccount(){
    if(menu.hidden) return;
    const r=toggle.getBoundingClientRect(),top=r.bottom+7;
    menu.style.top=top+'px';
    menu.style.right=Math.max(7,innerWidth-r.right)+'px';
    menu.style.maxHeight=Math.max(120,innerHeight-top-10)+'px';
  }
  function presence(){
    const field=$('availability');
    if(!field) return;
    const status=social?.status;
    field.disabled=!status||busy;
    const visibility=$('claim-online');
    if(visibility&&social&&!visibility.dataset.edited) visibility.checked=social.visible;
    field.value=status||'';
    $('account-label').textContent=status||'–';
    $('account-label').dataset.status=$('status-choice').dataset.status=status||'';
  }
  function accountMenu(profile){
    const signed=!!profile.profile;
    const item=(id,text,path)=>'<button id="'+id+'">'+icon(path)+text+'</button>';
    $('account-actions').innerHTML=(signed?
      item('claim-profile','Profile','M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 6 0 0 1 16 0v2')+
      '<label>Status<div id="status-choice"><select id="availability" disabled><option>Available</option><option>Away</option><option>Busy</option><option>Invisible</option></select></div></label>':'')+
      item('menu-history','History','M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2')+
      item('menu-inbox','Inbox<b id="menu-count" hidden></b>','M3 5h18v14H3zM3 6l9 7 9-7')+
      item('menu-settings','Settings','M3 7h5m4 0h9M3 17h10m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0')+
      (signed?item('claim-signout','Logout','M10 3H4v18h6M9 12h12m-5-5 5 5-5 5'):'');
    $('menu-history').onclick=()=>directory('recent');
    $('menu-inbox').onclick=()=>mail.open(null,mail.missed()>0);
    $('menu-settings').onclick=()=>{
      toggle.focus({preventScroll:true});
      $($('local').hidden?'setup-gear':'open-devices').click();
    };
    if(signed){
      $('availability').onchange=async e=>{
        const value=e.target.value;
        e.target.disabled=true;
        $('account-error').textContent='';
        await sync({action:'status',value});
        presence();
        if(social?.status!==value) $('account-error').textContent='Status could not be saved. Try again.';
      };
    }else{
      $('account-label').textContent='Guest';
      $('account-avatar').innerHTML=icon('M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 6 0 0 1 16 0v2');
    }
    $('account-name').textContent=signed?profile.name:'';
    toggle.setAttribute('aria-label',signed?'Account menu for '+profile.name:'Guest menu');
    toggle.hidden=false;
    presence();
  }
  function updateCount(){
    if(!$('menu-count')) return;
    $('menu-count').hidden=$('dm-total').hidden;
    $('menu-count').textContent=$('dm-total').textContent;
  }
  toggle.onclick=()=>{
    if(!menu.hidden) return closeAccount();
    $('account-error').textContent='';
    menu.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    positionAccount();
    updateCount();
    menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
  };
  menu.addEventListener('click',e=>{
    if(e.target.closest('button')&&!e.target.closest('#claim-signout')) closeAccount();
  },true);
  document.addEventListener('pointerdown',e=>{
    if(!menu.contains(e.target)&&!toggle.contains(e.target)) closeAccount();
  });
  document.addEventListener('focusin',e=>{
    if(!menu.contains(e.target)&&!toggle.contains(e.target)) closeAccount();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!menu.hidden){e.preventDefault();closeAccount();toggle.focus()}
  },true);
  window.addEventListener('resize',positionAccount);
  window.addEventListener('scroll',positionAccount);
  function display(state){
    social=state;
    const count=incoming();
    $('open-book').classList.toggle('has-requests',count>0);
    $('open-book').setAttribute('aria-label',count?'Connections, '+count+' incoming requests':'Connections');
    $('requests').textContent='Requests'+(count?' '+count:'');
    $('allow-requests').checked=!!social?.requests;
    $('share-online').checked=!!social?.visible;
    $('allow-requests').disabled=$('share-online').disabled=!social||busy;
    $('allow-video').disabled=!social||busy;
    $('allow-video').checked=!!social?.videoEnabled;
    mail.update(state);
    presence();updateCount();
    refresh();
    if(editing) actions(editing);
  }
  async function sync(change){
    if(!scope || busy) return;
    const seq=++version;
    if(change){
      busy=true;
    }
    const headers={'X-Guest':scope};
    const options={headers,cache:'no-store'};
    if(change){
      headers['Content-Type']='application/json';
      options.method='POST';
      options.body=JSON.stringify(change);
      $('book-error').textContent='';
    }
    try{
      const res=await fetch('/friends',options);
      if(res.status===409 && change?.action.startsWith('video-')){
        busy=false;
        await sync();
        $('book-error').textContent='Video invitation unavailable. Please try again later.';
        return;
      }
      if(res.status===409 && change?.action==='send'){
        const {reason}=await res.json();
        if(seq!==version) return;
        if(panel.open && (reason==='unavailable' || reason==='match')){
          unavailable.set(change.ticket,reason==='match'?'Match again to send a request':'Friend requests unavailable');
        }
        busy=false;
        await sync();
        if(panel.open) $('book-error').textContent={
          match:'This match has expired. Match again to send a friend request.',
          unavailable:'This person is not available for friend requests.',
          limit:'You’ve sent 10 friend requests in an hour. Please wait before sending another.'
        }[reason]||'Friend request unavailable.';
        return;
      }
      if(!res.ok) throw Error();
      const next=await res.json();
      if(seq!==version) return;
      busy=false;
      if(change?.key && next.video) mail.authorize(next.video,change.key);
      display(next);
      if(change) sync();
    }catch{
      if(seq!==version) return;
      busy=false;
      display(change?social:null);
      if(panel.open) $('book-error').textContent=change?.action==='send'?
        'Could not confirm the request. Check Requests before trying again.':
        'Could not update friends. Reopen Connections to refresh.';
      if(change) sync();
    }
  }
  function actionButton(box,label,action,subject,primary=false){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    button.dataset.action=action;
    if(primary) button.className='primary';
    button.onclick=async()=>{
      if(busy) return;
      if(action==='remove' && !confirm('Remove this friendship for both of you? Direct messages will be deleted for both of you. Private saves will remain.')) return;
      if(action==='send' && !confirm('Send a friend request using your guest name? Your nickname and notes stay private.')) return;
      button.disabled=true;
      await sync(action==='send'?{action,ticket:subject.ticket}:{action,id:subject.id});
      button.disabled=false;
    };
    box.append(button);
  }
  // A later verified match can renew a saved or recent entry for the same pair.
  function invitation(row,data){
    return [active,data.saved[row.key],data.recent.find(r=>r.key===row.key),row]
      .filter(r=>r?.key===row.key && r.ticket && r.time>Date.now()-7*86400000)
      .sort((a,b)=>b.time-a.time)[0];
  }
  function requestWait({ticket}){
    if(unavailable.has(ticket)) return unavailable.get(ticket);
    const until=social?.limitUntil||0;
    if(until<=Date.now()) return '';
    const date=new Date(until).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    return 'Hourly limit until '+date;
  }
  function actions(row){
    const match=invitation(row,read());
    const box=$('friend-action'),state=relationship(row.key);
    box.replaceChildren();
    const text=document.createElement('small');
    box.append(text);
    if(!social) text.textContent='Friends unavailable. Private saves still work.';
    else if(state?.state==='friends'){
      text.textContent='✓ Mutual friends'+(state.online?' · '+(state.status||'Online'):'');
      actionButton(box,'Remove friend','remove',state);
    }else if(state?.state==='incoming'){
      text.textContent='Wants to be friends';
      actionButton(box,'Accept','accept',state,true);
      actionButton(box,'Decline','decline',state);
    }else if(state?.state==='sent'){
      text.textContent='Request sent';
      actionButton(box,'Cancel request','cancel',state);
    }else if(match && requestWait(match)){
      text.textContent=requestWait(match);
    }else if(match){
      text.textContent='Separate from saving privately';
      actionButton(box,'Send friend request','send',match,true);
    }else text.textContent='Match again to send a request.';
  }
  $('allow-video').onchange=e=>sync({action:'video-setting',value:e.target.checked});
  $('allow-requests').onchange=e=>sync({action:'requests',value:e.target.checked});
  $('share-online').onchange=e=>sync({action:'visible',value:e.target.checked});
  $('privacy-book').onclick=()=>directory(tab==='privacy'?'recent':'privacy');
  $('friends-tab').onclick=()=>directory('friends-tab');
  $('requests').onclick=()=>directory('requests');
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) sync()});
  function read(){
    let data;
    try{data=JSON.parse(localStorage.getItem(storage))}catch{}
    const cutoff=Date.now()-7*86400000;
    // Never restore cleared history from a legacy disabled list.
    const recent=data?.enabled===false?[]:(data?.recent||[]).filter(p=>p.time>cutoff).slice(0,50);
    // A missed capture must not extend the life of an earlier Recent photo.
    for(const row of recent) if(row.photoTime<=cutoff) delete row.photo;
    return {enabled:true,saved:data?.saved||{},recent};
  }
  function write(data,silent=false){
    try{localStorage.setItem(storage,JSON.stringify(data))}
    catch{
      $('book-error').textContent='Could not save. Check storage permissions or free some space.';
      return false;
    }
    refresh();
    if(!silent) accountChanged?.();
    return true;
  }
  function refresh(){
    pill.hidden=!active || !storage;
    if(!pill.hidden){
      const saved=read().saved[active.key];
      pill.querySelector('span').textContent=saved?.alias||active.name;
      pill.querySelector('em').hidden=!seen;
      pill.classList.toggle('saved',!!saved);
      pill.title=(saved?'Edit ':'Save ')+active.name;
      pill.setAttribute('aria-label',pill.title+(saved?.alias?' · '+saved.alias:''));
    }
    if(panel.open && !editing && $('dm').hidden) list();
  }
  const rail=$('people');
  function navigation(){
    const remaining=rail.scrollWidth-rail.clientWidth;
    $('history-prev').disabled=rail.scrollLeft<1;
    $('history-next').disabled=rail.scrollLeft>=remaining-1;
    $('history-nav').hidden=tab!=='recent' || remaining<=1;
  }
  for(const [id,dir] of [['history-prev',-1],['history-next',1]]){
    $(id).onclick=()=>rail.scrollBy({left:dir*(rail.firstElementChild.offsetWidth+12),
      behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  rail.onscroll=navigation;
  new ResizeObserver(navigation).observe(rail);
  function starButton(card,row,contact){
    const star=document.createElement('button');
    star.type='button';
    star.className='history-star';
    star.textContent=contact?'★':'☆';
    star.title=(contact?'Unstar ':'Star ')+(contact?.alias||row.name);
    star.setAttribute('aria-label',star.title);
    star.setAttribute('aria-pressed',String(!!contact));
    star.onclick=()=>{
      const data=read(),entry=data.recent.find(r=>r.key===row.key);
      if(!entry) return list();
      const saved=data.saved[row.key];
      if(saved){
        // Keep private edits recoverable until this history entry expires.
        entry.alias=saved.alias;
        entry.memo=saved.memo;
        entry.photo??=saved.photo;
        delete data.saved[row.key];
      }else data.saved[row.key]={...entry};
      const index=[...rail.children].indexOf(card);
      if(write(data)) rail.children[index]?.querySelector('.history-star')?.focus({preventScroll:true});
    };
    card.append(star);
  }
  const profileDialog=$('view-profile');
  $('close-profile').onclick=()=>profileDialog.close();
  panel.addEventListener('close',()=>profileDialog.close());
  profileDialog.onclose=()=>$('profile-body').replaceChildren();
  function friendProfile(key){
    const row=relationship(key);
    if(row?.state!=='friends') return profileDialog.close();
    profileDialog.dataset.key=key;
    showProfile($('profile-body'),row.name,row.profile||{display:row.name,bio:'',tags:[]});
    $('profile-status').textContent=row.online?(row.status||'Online'):'Mutual friends';
    if(!profileDialog.open) profileDialog.showModal();
  }
  function list(){
    if(profileDialog.open) friendProfile(profileDialog.dataset.key);
    const data=read(),saved=tab==='saved';
    for(const id of ['recent','saved','friends-tab','requests','privacy-book'])
      $(id).setAttribute('aria-pressed',String(id==='privacy-book'?tab==='privacy':tab===id));
    $('history-options').hidden=tab!=='recent'||!data.recent.length;
    rail.classList.toggle('carousel',tab==='recent' && !!data.recent.length);
    if(tab!=='recent') $('history-nav').hidden=true;
    $('friend-privacy').hidden=tab!=='privacy';
    $('people').hidden=search.hidden=tab==='privacy';
    if(tab==='privacy') return;
    $('clear-recent').hidden=!data.recent.length;
    const query=search.value.trim().toLowerCase();
    const friends=tab==='friends-tab',requests=tab==='requests';
    const rows=friends||requests?(social?.items||[]).filter(r=>(r.state==='friends')===friends):
      saved?Object.values(data.saved).sort((a,b)=>b.time-a.time):data.recent;
    const people=$('people');
    const offset=people.scrollLeft;
    people.replaceChildren();
    for(const row of rows){
      const contact=data.saved[row.key];
      const recent=tab==='recent';
      const alias=contact?.alias||(recent && row.alias);
      if(!(row.name+' '+(alias||'')).toLowerCase().includes(query)) continue;
      const button=document.createElement('button');
      button.className='person';
      button.innerHTML='<b></b><span></span><i aria-hidden="true"></i>';
      avatar(button.firstChild,row,recent && row.photo?row:contact);
      const title=button.querySelector('span');
      title.textContent=alias||row.name;
      const details=document.createElement('small');
      const minutes=Math.floor((Date.now()-row.time)/60000);
      const when=active?.key===row.key?'In this chat':minutes<1?'Just now':minutes<60?minutes+'m ago':minutes<1440?Math.floor(minutes/60)+'h ago':new Date(row.time).toLocaleDateString();
      const status=friends?(row.online?(row.status||'Online'):'Mutual friends'):requests?
        (row.state==='sent'?'Sent':'Received')+' · '+when:when;
      details.textContent=(alias?row.name+' · ':'')+status;
      if(friends && row.online){details.className='friend-online';details.dataset.status=row.status}
      title.append(details);
      button.lastChild.textContent=contact?'★':'☆';
      button.lastChild.classList.toggle('gold',!!contact);
      button.onclick=()=>edit(active?.key===row.key?active:contact||row,true);
      const card=document.createElement('div');
      card.className='request-card';
      card.append(button);
      const link=friends||requests?row:relationship(row.key);
      if(link?.state==='friends'){
        const send=document.createElement('button');
        send.className='primary';
        send.textContent='Message'+(link.unread&&!mail.muted(link.id)?' · '+link.unread:'');
        send.onclick=()=>mail.open(link.id);
        card.append(send);
        if(friends){
          const view=document.createElement('button');
          view.textContent='View profile';
          view.onclick=()=>friendProfile(row.key);
          card.append(view);
        }
      }else if(link?.state==='incoming'){
        actionButton(card,'Accept','accept',link,true);
        if(requests) actionButton(card,'Decline','decline',link);
        else details.textContent+=' · Friend request';
      }else if(link?.state==='sent'){
        if(requests) actionButton(card,'Cancel request','cancel',link);
        else details.textContent+=' · Request pending';
      }else if(social){
        const match=invitation(row,data);
        const wait=match && requestWait(match);
        if(wait) details.textContent+=' · '+wait;
        else if(match) actionButton(card,'Add friend','send',match,true);
        else details.textContent+=' · Match again to send a request';
      }
      if(recent){
        button.lastChild.remove();
        starButton(card,row,contact);
      }else if(saved) card.classList.add('connection-row');
      people.append(card);
    }
    people.scrollLeft=offset;
    if(!people.childElementCount){
      people.classList.remove('carousel');
      if(tab==='recent'&&!query){$('history-nav').hidden=true;return}
      const empty=document.createElement('p');
      empty.textContent=query?'No matching connections.':(friends||requests)&&!social?'Friends unavailable. Reopen to retry.':
        friends?'Accept a request to become mutual friends.':requests?'No pending requests. Requests expire after 7 days.':'Use the star on a partner’s video to save them here.';
      people.append(empty);
    }
    if(tab==='recent') requestAnimationFrame(navigation);
  }
  function directory(next){
    if(next!==tab) rail.scrollLeft=0;
    mail.reset();
    editing=null;
    tab=next;
    $('book-title').textContent='Connections';
    $('contact-form').hidden=true;
    $('directory').hidden=false;
    $('book-error').textContent=search.value='';
    list();
    if(!panel.open) panel.showModal();
    $(tab==='privacy'?'privacy-book':tab).focus();
    sync();
  }
  function edit(row,back){
    mail.reset();
    editing=row;
    actions(row);
    sync();
    fromList=back;
    const data=read(),contact=data.saved[row.key];
    const recent=data.recent.find(r=>r.key===row.key);
    const image=contact?.photo?contact:recent;
    $('book-title').textContent=contact?'Edit connection':'Save connection';
    $('photo-option').hidden=!image?.photo && active?.key!==row.key;
    $('keep-photo').checked=true;
    $('photo-label').textContent=image?.photo?'Keep snapshot':'Save a snapshot if allowed';
    const preview=$('photo-preview');
    preview.hidden=!image?.photo;
    if(image?.photo) avatar(preview,row,image);
    else preview.replaceChildren();
    $('original').textContent=row.name;
    showProfile($('friend-profile'),row.name,relationship(row.key)?.profile);
    $('book-error').textContent='';
    $('alias').value=contact?.alias??recent?.alias??'';
    $('memo').value=contact?.memo??recent?.memo??'';
    $('remove-contact').hidden=!contact;
    $('keep').textContent=contact?'Save changes':'Save';
    $('directory').hidden=true;
    $('contact-form').hidden=false;
    if(!panel.open) panel.showModal();
    $('book-close').focus();
  }
  function done(){
    if(fromList) directory(tab);
    else panel.close();
  }
  $('open-book').onclick=()=>mail.pending()?mail.open(mail.pending()):!$('dm-total').hidden?mail.open(null,mail.missed()>0):directory(incoming()?'requests':'recent');
  $('book-close').onclick=()=>panel.close();
  panel.onclose=()=>{if(panel.open) return;unavailable.clear();mail.reset();editing=null;$('contact-form').reset();search.value=''};
  $('recent').onclick=()=>directory('recent');
  $('saved').onclick=()=>directory('saved');
  search.oninput=list;
  pill.onclick=()=>edit(active,false);
  $('back-book').onclick=done;
  $('contact-form').onsubmit=async e=>{
    e.preventDefault();
    const row=editing,session=active;
    const {key,name,time,ticket}=row;
    const keep=$('keep-photo').checked;
    const initial=read();
    let photo=keep?(initial.saved[key]?.photo||initial.recent.find(r=>r.key===key)?.photo):undefined;
    if(keep && !photo && session?.key===key && canCapture){
      $('keep').disabled=true;
      try{
        if(await canCapture() && active===session && editing===row && panel.open &&
           !$('contact-form').hidden && $('keep-photo').checked && !$('stage').classList.contains('shielded')){
          photo=thumbnail($('remote'));
        }
      }catch{
        // Missing video or an unavailable permission check still permits a text save.
      }finally{$('keep').disabled=false}
      if(editing!==row || !panel.open || $('contact-form').hidden || active!==session) return;
    }
    const data=read();
    const recent=data.recent.find(r=>r.key===key);
    if(recent){
      delete recent.alias;
      delete recent.memo;
      if(!keep) delete recent.photo;
    }
    const source=data.saved[key]?.photo===photo?data.saved[key]:recent;
    data.saved[key]={key,name,time,ticket,photo,synced:photo?source?.synced:undefined,photoTime:photo?source?.photoTime:undefined,alias:$('alias').value.trim(),memo:$('memo').value.trim()};
    if(write(data)){
      if(!keep && active?.key===key) cancelPhoto();
      done();
    }
  };
  $('remove-contact').onclick=()=>{
    if(!confirm('Remove this saved connection and its private note?')) return;
    const data=read();
    delete data.saved[editing.key];
    const recent=data.recent.find(r=>r.key===editing.key);
    if(recent){delete recent.memo;delete recent.alias;delete recent.photo}
    if(write(data)){
      if(active?.key===editing.key) cancelPhoto();
      done();
    }
  };
  $('clear-recent').onclick=()=>{
    if(confirm('Clear recent history? Saved connections will remain.')) write({...read(),recent:[]});
  };
  function cancelPhoto(){
    captureVersion++;
  }
  function schedule(){
    clearTimeout(timer);
    if(!active || !storage) return;
    const data=read();
    const old=data.saved[active.key];
    if(old && old.time!==active.time){
      old.time=active.time;
      old.ticket=active.ticket;
      write(data);
    }
    const session=active,version=++captureVersion;
    const current=()=>active===session && version===captureVersion;
    async function capture(attempt){
      if(!current()) return;
      try{
        // Only an explicit approval permits capture. A denial ends retries.
        const allowed=await canCapture?.();
        if(allowed===false || !current()) return;
        const data=read();
        const entry=data.recent.find(r=>r.key===session.key && r.time===session.time);
        if(!entry) return;
        const photo=allowed===true && !$('stage').classList.contains('shielded') && thumbnail($('remote'));
        if(photo){
          entry.photo=photo;
          delete entry.synced;
          delete entry.photoTime;
          const saved=data.saved[entry.key];
          if(saved){saved.photo=photo;delete saved.synced;delete saved.photoTime}
          write(data);
          return;
        }
      }catch{
        // Keep the earlier photo when the video or permission check fails.
      }
      if(current() && attempt<5) timer=setTimeout(()=>capture(attempt+1),2000);
    }
    timer=setTimeout(()=>{
      const data=read();
      if(active!==session) return;
      const prior=data.recent.find(r=>r.key===session.key);
      const entry={...session};
      if(prior?.photo){
        entry.photo=prior.photo;
        entry.synced=prior.synced;
        entry.photoTime=prior.photoTime??prior.time;
      }
      data.recent=[entry,...data.recent.filter(r=>r.key!==entry.key)].slice(0,50);
      if(write(data)) capture(0);
    },Math.max(0,session.time+10000-Date.now()));
  }
  function end(){
    canCapture=null;
    clearTimeout(timer);
    active=null;
    refresh();
  }
  function recognize(){
    const data=read();
    seen=active && (relationship(active.key)?.state==='friends' || data.saved[active.key] || data.recent.some(r=>r.key===active.key));
    refresh();
    schedule();
  }
  window.addEventListener('storage',e=>{
    if(storage && e.key===storage) refresh();
  });
  return {
    sync,
    videoEnded:mail.videoEnded,
    inviteIdentity(row,node){
      const data=read(),saved=data.saved[row.key];
      avatar(node,row,saved?.photo?saved:data.recent.find(r=>r.key===row.key));
      return saved?.alias||row.name;
    },
    init(profile){
      if(scope!==profile.scope) mail.init(profile.scope);
      scope=profile.scope;
      sync();
      storage='hello.contacts.'+profile.scope;
      if(!profile.profile) try{
        for(const key of Object.keys(localStorage))
          if(key.startsWith('hello.contacts.') && key!==storage) localStorage.removeItem(key);
      }catch{}
      $('my-name').textContent=profile.profile?'@'+profile.name:'Your guest name · '+profile.name;
      accountMenu(profile);
      accountChanged=claim(profile,read,write,()=>social,sync);
      $('open-book').hidden=false;
      write(read());
      recognize();
    },
    begin(contact,checkSnapshot){
      if(!contact) return;
      canCapture=checkSnapshot;
      active={key:contact.key,name:contact.name,ticket:contact.ticket,time:Date.now()};
      if(storage) recognize();
    },
    end,
    forget(key){
      if(active?.key===key) end();
      if(editing?.key===key) panel.close();
      if(!storage) return;
      const data=read();
      delete data.saved[key];
      data.recent=data.recent.filter(row=>row.key!==key);
      write(data);
    }
  };
}
