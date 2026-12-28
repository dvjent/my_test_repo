import metadata from 'flag-icons/country.json' with {type:'json'};

export function multiPicker(kind,items,selected,apply){
  const isCountry=kind==='country';
  const plural=isCountry?'countries':'languages';
  const $=id=>document.getElementById(id);
  const dialog=$(kind+'-picker'), search=$(kind+'-search'), list=$(kind+'-list');
  const continent=new Map(metadata.map(item=>[item.code.toUpperCase(),item.continent]));
  const groups=new Map();
  const normalize=text=>text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  let draft;
  function button(label,action){
    const el=document.createElement('button');
    el.type='button';
    el.textContent=label;
    el.onclick=action;
    return el;
  }
  function build(){
    for(const [code,name] of items){
      const group=isCountry?continent.get(code)||'Other'
        :name[0]<'G'?'A – F':name[0]<'M'?'G – L':name[0]<'S'?'M – R':'S – Z';
      if(!groups.has(group)) groups.set(group,[]);
      const tile=button(name,()=>{
        if(draft.has(code)) draft.delete(code);
        else draft.add(code);
        refresh();
      });
      let native='';
      if(isCountry){
        const flag=new Image(32,24);
        flag.alt='';
        flag.loading='lazy';
        flag.src='/flags/'+code+'.svg';
        tile.prepend(flag);
      }else{
        const local=new Intl.DisplayNames([code],{type:'language'});
        if(local.resolvedOptions().locale.split('-')[0]===code) native=local.of(code);
        const caption=document.createElement('small');
        caption.dir='auto';
        caption.textContent=native && native!==name?native:code.toUpperCase();
        tile.append(caption);
      }
      tile.dataset.code=code;
      const aliases=code==='bn'?'Bengali':'';
      groups.get(group).push({tile,code,key:normalize([name,code,native,aliases].join(' '))});
    }
    for(const group of [...groups.keys()].sort()){
      const entries=groups.get(group);
      const section=document.createElement('section');
      const bar=document.createElement('div');
      bar.className='row';
      const title=document.createElement('h3');
      title.textContent=group;
      const toggle=on=>{
        for(const {tile,code} of entries){
          if(tile.hidden) continue;
          if(on) draft.add(code);
          else draft.delete(code);
        }
        refresh();
      };
      bar.append(title,button('Select all',()=>toggle(true)),button('Clear',()=>toggle(false)));
      const grid=document.createElement('div');
      grid.className=isCountry?'flag-grid':'language-grid';
      grid.append(...entries.map(entry=>entry.tile));
      section.append(bar,grid);
      section.setAttribute('aria-label',group);
      list.append(section);
      groups.set(group,{entries,section});
    }
  }
  function refresh(){
    const query=normalize(search.value.trim());
    let any=false;
    for(const {entries,section} of groups.values()){
      let visible=false;
      for(const {tile,key,code} of entries){
        tile.hidden=!key.includes(query);
        tile.setAttribute('aria-pressed',String(draft.has(code)));
        if(!tile.hidden) visible=true;
      }
      section.hidden=!visible;
      if(visible) any=true;
    }
    $('no-'+plural).hidden=any;
    $(kind+'-count').textContent=draft.size?draft.size+' selected':isCountry?'Worldwide':'Any language';
  }
  $('browse-'+plural).onclick=()=>{
    if(!groups.size) build();
    draft=new Set(selected);
    search.value='';
    refresh();
    dialog.showModal();
    list.scrollTop=0;
  };
  search.oninput=()=>{refresh();list.scrollTop=0};
  $('clear-'+plural).onclick=()=>{draft.clear();refresh()};
  $('cancel-'+plural).onclick=()=>dialog.close();
  $('apply-'+plural).onclick=()=>{
    if(draft.size!==selected.size || [...draft].some(code=>!selected.has(code))){
      selected.clear();
      for(const code of draft) selected.add(code);
      apply();
    }
    dialog.close();
  };
}
