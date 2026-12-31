"""Check video hit targets and the custom blocked-autoplay fallback."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

url=os.getenv('APP_URL','http://localhost:3300')
with sync_playwright() as pw:
    # Firefox needs a reachable non-loopback media address on the test server.
    firefox=os.getenv('BROWSER')=='firefox'
    browser=pw.firefox.launch(firefox_user_prefs={
        'media.navigator.streams.fake':True,'media.navigator.permission.disabled':True,
        'media.peerconnection.ice.loopback':True,'media.peerconnection.ice.obfuscate_host_addresses':False,
        'media.peerconnection.ice.proxy_only_if_behind_proxy':False,'media.peerconnection.ice.allow_link_local':True,
    }) if firefox else pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    pages=[]
    for mobile in (False,True):
        p=browser.new_page(viewport=dict(width=390,height=844) if mobile else dict(width=1280,height=800),
                           has_touch=mobile,is_mobile=mobile and not firefox)
        p.set_default_timeout(14000)
        enter_chat_site(p,url)
        p.evaluate("""transient=>{
          const video=document.querySelector('#remote');
          window.promptShown=false;
          new MutationObserver(()=>{if(!document.querySelector("#play-remote").hidden) window.promptShown=true}).observe(
            document.querySelector('#play-remote'),{attributes:true,attributeFilter:['hidden']});
          video.autoplay=false;
          video.play=()=>{
            delete video.play;
            if(transient) setTimeout(()=>video.play(),150);
            return Promise.reject(new DOMException('Autoplay blocked','NotAllowedError'));
          };
        }""",mobile)
        p.click('#stop')
        pages.append(p)
    # Desktop stays blocked until clicked. Touch playback recovers before the prompt.
    pages[0].wait_for_selector('#video-overlay #play-remote')
    pages[0].click('#play-remote')
    for p in pages:
        p.wait_for_selector('#badge .connected',state='attached')
        expect(p.locator('#play-remote')).to_be_hidden()
        assert not p.locator('video[controls]').count()
    for mobile,p in enumerate(pages):
        if mobile: assert not p.evaluate('window.promptShown')
        if firefox:
            for name in ('local','remote'):
                expect(p.locator('#'+name)).to_be_hidden()
                view=p.locator('#'+name+'-view')
                expect(view).to_be_visible()
                assert view.evaluate('''async c=>{
                    const pixels=()=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
                    const a=pixels();
                    await new Promise(resolve=>setTimeout(resolve,1250));
                    return pixels().some((n,i)=>n!==a[i]);
                }'''),name
        p.evaluate('''()=>document.addEventListener('contextmenu',e=>{
            window.menuBlocked=e.defaultPrevented && !!e.target.closest('#video-overlay');
        },{once:true})''')
        p.click('#stage',button='right')
        assert p.evaluate('window.menuBlocked')
        activate=p.tap if mobile else p.click
        for layout in ('pip','stacked','split'):
            if mobile:
                activate('#stage')
            else:
                p.hover('#stage')
            activate('#layouts [data-layout='+layout+']')
            expect(p.locator('#stage')).to_have_attribute('data-layout',layout)
            for selector in ('#remote','#local'):
                assert p.eval_on_selector(selector,"""v=>{
                  const surface=document.getElementById(v.id+'-view') || v;
                  const {x,y,width,height}=surface.getBoundingClientRect();
                  return width>0 && height>0 && !v.controls && !v.paused && [0.25,0.5,0.75].every(f=>
                    document.elementFromPoint(x+width*f,y+height/2)?.closest('#video-overlay'));
                }"""),(mobile,layout,selector)
        activate('#mic')
        expect(p.locator('#mic')).to_have_class('off')
    browser.close()
    print('Video overlay and blocked autoplay passed on desktop and touch')
