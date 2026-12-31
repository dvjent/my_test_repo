import {inbox} from './inbox.js';
// Local address book. Names can collide, so every lookup uses the pair key.
export function connections(){
  const $=id=>document.getElementById(id);
  const panel=$('book'),pill=$('partner-name'),search=$('book-search'),remember=$('remember');
  let storage,active,timer,editing,fromList,tab='recent',seen;
  let scope,social,busy=false,version=0;
  const relationship=key=>social?.items.find(item=>item.key===key);
  const incoming=()=>social?.items.filter(item=>item.state==='incoming').length||0;
  const mail=inbox({$,sync,scope:()=>scope,back:()=>directory(tab),
    name:row=>read().saved[row.key]?.alias||row.name});
  function display(state){
    social=state;
    const count=incoming();
    $('open-book').classList.toggle('has-requests',count>0);
    $('open-book').setAttribute('aria-label',count?'Connections, '+count+' incoming requests':'Connections');
    $('requests').textContent='Requests'+(count?' '+count:'');
    $('allow-requests').checked=!!social?.requests;
    $('share-online').checked=!!social?.visible;
    $('allow-requests').disabled=$('share-online').disabled=!social||busy;
    mail.update(state);
    refresh();
    if(editing) actions(editing);
  }
  async function sync(change){
    if(!scope || busy) return;
    const seq=++version;
    if(change) busy=true;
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
      if(!res.ok) throw Error();
      const next=await res.json();
      if(seq!==version) return;
      busy=false;
      display(next);
      if(change) sync();
    }catch{
      if(seq!==version) return;
      busy=false;
      display(change?social:null);
      if(panel.open) $('book-error').textContent=change?.action==='send'?
        'Request unavailable. Check for an existing request or try again after a new match.':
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
  function actions(row){
    const match=invitation(row,read());
    const box=$('friend-action'),state=relationship(row.key);
    box.replaceChildren();
    const text=document.createElement('small');
    box.append(text);
    if(!social) text.textContent='Friends unavailable. Private saves still work.';
    else if(state?.state==='friends'){
      text.textContent='✓ Mutual friends'+(state.online?' · Online':'');
      actionButton(box,'Remove friend','remove',state);
    }else if(state?.state==='incoming'){
      text.textContent='Wants to be friends';
      actionButton(box,'Accept','accept',state,true);
      actionButton(box,'Decline','decline',state);
    }else if(state?.state==='sent'){
      text.textContent='Request sent';
      actionButton(box,'Cancel request','cancel',state);
    }else if(match){
      text.textContent='Separate from saving privately';
      actionButton(box,'Send friend request','send',match,true);
    }else text.textContent='Match again to send a request.';
  }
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
    return {enabled:!!data?.enabled,saved:data?.saved||{},
      recent:data?.enabled?data.recent.filter(p=>p.time>cutoff).slice(0,50):[]};
  }
  function write(data){
    try{localStorage.setItem(storage,JSON.stringify(data))}
    catch{
      $('book-error').textContent='Could not save. Check storage permissions or free some space.';
      return false;
    }
    refresh();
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
  function list(){
    const data=read(),saved=tab==='saved';
    remember.checked=data.enabled;
    for(const id of ['recent','saved','friends-tab','requests','privacy-book'])
      $(id).setAttribute('aria-pressed',String(id==='privacy-book'?tab==='privacy':tab===id));
    $('history-options').hidden=tab!=='recent';
    $('friend-privacy').hidden=tab!=='privacy';
    $('people').hidden=search.hidden=tab==='privacy';
    if(tab==='privacy') return;
    $('clear-recent').hidden=!data.recent.length;
    const query=search.value.trim().toLowerCase();
    const friends=tab==='friends-tab',requests=tab==='requests';
    const rows=friends||requests?(social?.items||[]).filter(r=>(r.state==='friends')===friends):
      saved?Object.values(data.saved).sort((a,b)=>b.time-a.time):data.recent;
    const people=$('people');
    people.replaceChildren();
    for(const row of rows){
      const contact=data.saved[row.key];
      const alias=contact?.alias;
      if(!(row.name+' '+(alias||'')).toLowerCase().includes(query)) continue;
      const button=document.createElement('button');
      button.className='person';
      button.innerHTML='<b></b><span></span><i aria-hidden="true"></i>';
      button.firstChild.textContent=(row.name.match(/[A-Z]/g)||[]).join('');
      const title=button.querySelector('span');
      title.textContent=alias||row.name;
      const details=document.createElement('small');
      const minutes=Math.floor((Date.now()-row.time)/60000);
      const when=active?.key===row.key?'In this chat':minutes<1?'Just now':minutes<60?minutes+'m ago':minutes<1440?Math.floor(minutes/60)+'h ago':new Date(row.time).toLocaleDateString();
      const status=friends?(row.online?'Online':'Mutual friends'):requests?
        (row.state==='sent'?'Sent':'Received')+' · '+when:when;
      details.textContent=(alias?row.name+' · ':'')+status;
      if(friends && row.online) details.className='friend-online';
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
        send.textContent='Message'+(link.unread?' · '+link.unread:'');
        send.onclick=()=>mail.open(link.id);
        card.append(send);
      }else if(link?.state==='incoming'){
        actionButton(card,'Accept','accept',link,true);
        if(requests) actionButton(card,'Decline','decline',link);
        else details.textContent+=' · Friend request';
      }else if(link?.state==='sent'){
        if(requests) actionButton(card,'Cancel request','cancel',link);
        else details.textContent+=' · Request pending';
      }else if(social){
        const match=invitation(row,data);
        if(match) actionButton(card,'Add friend','send',match,true);
        else details.textContent+=' · Match again to send a request';
      }
      if(!requests && !friends) card.classList.add('connection-row');
      people.append(card);
    }
    if(!people.childElementCount){
      const empty=document.createElement('p');
      empty.textContent=query?'No matching connections.':(friends||requests)&&!social?'Friends unavailable. Reopen to retry.':
        friends?'Accept a request to become mutual friends.':requests?'No pending requests. Requests expire after 7 days.':saved?'Use the star on a partner’s video to save them here.':data.enabled?'Partners appear here after 10 seconds of connected video.':'Turn on recent connections to find people you met. You can always save a partner with the star.';
      people.append(empty);
    }
  }
  function directory(next){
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
    const contact=read().saved[row.key];
    $('book-title').textContent=contact?'Edit connection':'Save connection';
    $('original').textContent=row.name;
    $('book-error').textContent='';
    $('alias').value=contact?.alias||'';
    $('memo').value=contact?.memo||'';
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
  $('open-book').onclick=()=>!$('dm-total').hidden?mail.open():directory(incoming()?'requests':'recent');
  $('book-close').onclick=()=>panel.close();
  panel.onclose=()=>{if(panel.open) return;mail.reset();editing=null;$('contact-form').reset();search.value=''};
  $('recent').onclick=()=>directory('recent');
  $('saved').onclick=()=>directory('saved');
  search.oninput=list;
  pill.onclick=()=>edit(active,false);
  $('back-book').onclick=done;
  $('contact-form').onsubmit=e=>{
    e.preventDefault();
    const data=read();
    const {key,name,time,ticket}=editing;
    data.saved[key]={key,name,time,ticket,alias:$('alias').value.trim(),memo:$('memo').value.trim()};
    if(write(data)) done();
  };
  $('remove-contact').onclick=()=>{
    if(!confirm('Remove this saved connection and its private note?')) return;
    const data=read();
    delete data.saved[editing.key];
    if(write(data)) done();
  };
  $('clear-recent').onclick=()=>{
    if(confirm('Clear recent history? Saved connections will remain.')) write({...read(),recent:[]});
  };
  remember.onchange=()=>{
    const data=read();
    if(!remember.checked && data.recent.length && !confirm('Turn off history and clear Recent? Saved connections will remain.')) return list();
    data.enabled=remember.checked;
    if(!data.enabled) data.recent=[];
    if(!write(data)) list();
    else schedule();
  };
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
    if(!data.enabled) return;
    timer=setTimeout(()=>{
      const data=read();
      if(!active || !data.enabled) return;
      data.recent=[active,...data.recent.filter(r=>r.key!==active.key)].slice(0,50);
      write(data);
    },Math.max(0,active.time+10000-Date.now()));
  }
  function end(){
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
    init(profile){
      if(scope!==profile.scope) mail.init();
      scope=profile.scope;
      sync();
      storage='hello.contacts.'+profile.scope;
      try{
        for(const key of Object.keys(localStorage))
          if(key.startsWith('hello.contacts.') && key!==storage) localStorage.removeItem(key);
      }catch{}
      $('my-name').textContent='Your guest name · '+profile.name;
      $('open-book').hidden=false;
      write(read());
      recognize();
    },
    begin(contact){
      if(!contact) return;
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
