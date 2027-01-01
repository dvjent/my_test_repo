// Optional revocation outside the chat UI. Use the current identity only.
(async()=>{
  const control=document.getElementById('prevent-frames');
  const status=document.getElementById('frame-status');
  try{
    const age=await fetch('/age',{cache:'no-store'});
    if(!age.ok||!(await age.json()).confirmed) return;
    const session=await fetch('/guest',{cache:'no-store'});
    if(!session.ok) return;
    const {scope}=await session.json();
    async function update(change){
      const headers={'X-Guest':scope};
      const options={cache:'no-store',headers};
      if(change){
        headers['Content-Type']='application/json';
        headers['X-Snapshot-Terms']='history-v1';
        options.method='POST';
        options.body=JSON.stringify({action:'snapshots',value:!control.checked});
      }
      const result=await fetch('/friends',options);
      if(!result.ok) throw Error();
      control.checked=!(await result.json()).snapshots;
    }
    await update(false);
    control.parentNode.hidden=false;
    control.onchange=async()=>{
      control.disabled=true;
      try{
        await update(true);
        status.textContent='Preference saved.';
      }catch{
        control.checked=!control.checked;
        status.textContent='Could not confirm your change. Reload and try again.';
      }finally{control.disabled=false}
    };
  }catch{status.textContent='Reload to check your snapshot preference.'}
})();
