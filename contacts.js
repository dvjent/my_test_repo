// Local address book. Names can collide, so every lookup uses the pair key.
export function connections(){
  const $=id=>document.getElementById(id);
  const panel=$('book'),pill=$('partner-name'),search=$('book-search'),remember=$('remember');
  let storage,active,timer,editing,fromList,tab='recent',seen;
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
    if(panel.open && !editing) list();
  }
  function list(){
    const data=read(),saved=tab==='saved';
    remember.checked=data.enabled;
    $('recent').setAttribute('aria-pressed',String(!saved));
    $('saved').setAttribute('aria-pressed',String(saved));
    $('history-options').hidden=saved;
    $('clear-recent').hidden=!data.recent.length;
    const query=search.value.trim().toLowerCase();
    const rows=saved?Object.values(data.saved).sort((a,b)=>b.time-a.time):data.recent;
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
      details.textContent=(alias?row.name+' · ':'')+when;
      title.append(details);
      button.lastChild.textContent=contact?'★':'☆';
      button.lastChild.classList.toggle('gold',!!contact);
      button.onclick=()=>edit(row,true);
      people.append(button);
    }
    if(!people.childElementCount){
      const empty=document.createElement('p');
      empty.textContent=query?'No matching connections.':saved?'Use the star on a partner’s video to save them here.':data.enabled?'Partners appear here after 10 seconds of connected video.':'Turn on recent connections to find people you met. You can always save a partner with the star.';
      people.append(empty);
    }
  }
  function directory(next){
    editing=null;
    tab=next;
    $('book-title').textContent='Connections';
    $('contact-form').hidden=true;
    $('directory').hidden=false;
    $('book-error').textContent=search.value='';
    list();
    if(!panel.open) panel.showModal();
    $(tab).focus();
  }
  function edit(row,back){
    editing=row;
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
  $('open-book').onclick=()=>directory('recent');
  $('book-close').onclick=()=>panel.close();
  panel.onclose=()=>{if(panel.open) return;editing=null;$('contact-form').reset();search.value=''};
  $('recent').onclick=()=>directory('recent');
  $('saved').onclick=()=>directory('saved');
  search.oninput=list;
  pill.onclick=()=>edit(active,false);
  $('back-book').onclick=done;
  $('contact-form').onsubmit=e=>{
    e.preventDefault();
    const data=read();
    data.saved[editing.key]={...editing,alias:$('alias').value.trim(),memo:$('memo').value.trim()};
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
    seen=active && (data.saved[active.key] || data.recent.some(r=>r.key===active.key));
    refresh();
    schedule();
  }
  window.addEventListener('storage',e=>{
    if(storage && e.key===storage) refresh();
  });
  return {
    init(profile){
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
      active={key:contact.key,name:contact.name,time:Date.now()};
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
