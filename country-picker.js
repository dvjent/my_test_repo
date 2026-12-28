import metadata from 'flag-icons/country.json' with {type:'json'};

export function countryPicker(regions,selected,apply){
  const $=id=>document.getElementById(id);
  const dialog=$('country-picker'), search=$('country-search'), list=$('country-list');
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
    for(const [code,name] of regions){
      const group=continent.get(code)||'Other';
      if(!groups.has(group)) groups.set(group,[]);
      const tile=button(name,()=>{
        if(draft.has(code)) draft.delete(code);
        else draft.add(code);
        refresh();
      });
      const flag=new Image(32,24);
      flag.alt='';
      flag.loading='lazy';
      flag.src='/flags/'+code+'.svg';
      tile.prepend(flag);
      tile.dataset.code=code;
      groups.get(group).push({tile,code,key:normalize(name+' '+code)});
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
      grid.className='flag-grid';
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
    $('no-countries').hidden=any;
    $('country-count').textContent=draft.size?draft.size+' selected':'Worldwide';
  }
  $('browse-countries').onclick=()=>{
    if(!groups.size) build();
    draft=new Set(selected);
    search.value='';
    refresh();
    dialog.showModal();
    list.scrollTop=0;
  };
  search.oninput=()=>{refresh();list.scrollTop=0};
  $('clear-countries').onclick=()=>{draft.clear();refresh()};
  $('cancel-countries').onclick=()=>dialog.close();
  $('apply-countries').onclick=()=>{
    if(draft.size!==selected.size || [...draft].some(code=>!selected.has(code))){
      selected.clear();
      for(const code of draft) selected.add(code);
      apply();
    }
    dialog.close();
  };
}
