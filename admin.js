const $=id=>document.getElementById(id);
const reasons={spam:'Spam or scam',sexual:'Sexual content',harassment:'Harassment or threats',underage:'Suspected minor',other:'Other violation'};
let page=0,version=0;
function signedIn(ok){
  $('login').hidden=ok;
  $('dashboard').hidden=$('logout').hidden=!ok;
  if(!ok){
    version++;
    $('rows').replaceChildren();
    $('password').focus();
  }
}
async function request(action,data={}){
  $('status').textContent='';
  try{
    const res=await fetch('/admin/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(res.ok) return await res.json();
    if(res.status===401){
      signedIn(false);
      if(action==='login') $('status').textContent='Incorrect password.';
      return;
    }
    $('status').textContent=({429:'Too many attempts. Try again in a minute.',503:'Admin access is not configured.'})[res.status]||'Request failed. Refresh and try again.';
  }catch{$('status').textContent='Connection lost. Please reload.';}
}
function element(tag,text){
  const el=document.createElement(tag);
  el.textContent=text;
  return el;
}
function card(row){
  const item=document.createElement('article'), info=document.createElement('div'), actions=document.createElement('div');
  actions.className='actions';
  info.append(element('b',reasons[row.reason]||'Other violation'));
  if(row.banned || row.reviewed) info.append(element('em',row.banned?'Banned':'Reviewed'));
  info.append(element('small','#'+row.id+' · '+new Date(row.time).toLocaleString()+(row.blocked?' · Blocked by reporter':'')),
    element('small','Reported browser '+row.subject+' · '+row.reporters+' unique reporter'+(row.reporters===1?'':'s')),
    element('small','Reporter '+row.reporter));
  function action(op,label){
    const button=element('button',label);
    if(op==='ban') button.className='danger';
    button.onclick=async()=>{
      if(op!=='review' && !confirm(label+' '+row.subject+'?')) return;
      button.disabled=true;
      if(await request(op,{id:row.id})) await load();
      button.disabled=false;
    };
    actions.append(button);
  }
  if(!row.reviewed) action('review','Mark reviewed');
  if(row.banned) action('unban','Lift ban');
  else action('ban','Ban browser');
  item.append(info,actions);
  return item;
}
async function load(){
  const seq=++version;
  const result=await request('reports',{filter:$('filter').value,page});
  if(!result || seq!==version) return;
  signedIn(true);
  if(page && !result.rows.length){page--;return load();}
  $('rows').replaceChildren(...result.rows.slice(0,25).map(card));
  $('empty').hidden=!!result.rows.length;
  $('page').textContent='Page '+(page+1);
  $('prev').disabled=!page;
  $('next').disabled=result.rows.length<=25;
}
$('login').onsubmit=async e=>{
  e.preventDefault();
  const password=$('password').value;
  $('password').value='';
  if(await request('login',{password})) load();
};
$('logout').onclick=async()=>{if(await request('logout')) signedIn(false);};
$('filter').onchange=()=>{page=0;load();};
$('prev').onclick=()=>{page--;load();};
$('next').onclick=()=>{page++;load();};
$('refresh').onclick=load;
load();
