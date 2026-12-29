// Apply the saved theme before the page paints, including on the privacy page.
(()=>{
  const key='hello.darkMode';
  function apply(dark){
    document.documentElement.classList.toggle('dark',dark);
    for(const button of document.querySelectorAll('.theme-switch'))
      button.setAttribute('aria-checked',String(dark));
  }
  try{apply(localStorage.getItem(key)==='true');}catch{}
  window.addEventListener('storage',event=>{
    if(event.key===key || event.key===null) apply(event.newValue==='true');
  });
  document.addEventListener('DOMContentLoaded',()=>{
    apply(document.documentElement.classList.contains('dark'));
    for(const button of document.querySelectorAll('.theme-switch')){
      button.onclick=()=>{
        const dark=!document.documentElement.classList.contains('dark');
        apply(dark);
        try{localStorage.setItem(key,String(dark));}catch{}
      };
    }
  });
})();
