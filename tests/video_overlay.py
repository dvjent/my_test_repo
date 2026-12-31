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
    desktop=pages[0]
    desktop.click('#play-remote')
    desktop.wait_for_selector('#stage.paired.shielded.clearing')
    expect(desktop.locator('#local')).to_have_css('filter','none')
    expect(desktop.locator('#remote')).to_have_css('animation-name','clear-partner')
    expect(desktop.locator('#remote')).to_have_css('filter','none',timeout=6000)
    for p in pages:
        p.wait_for_selector('#badge .connected',state='attached')
        expect(p.locator('#play-remote')).to_be_hidden()
        assert not p.locator('video[controls]').count()
    for mobile,p in enumerate(pages):
        p.wait_for_selector('#stage.paired:not(.shielded)')
        if mobile: assert not p.evaluate('window.promptShown')
        assert not p.locator('.video-frame').count()
        for selector in ('#remote','#local'):
            expect(p.locator(selector)).to_be_visible()
            assert p.eval_on_selector(selector,'v=>v.tagName==="VIDEO" && v.videoWidth>0')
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
                  const {x,y,width,height}=v.getBoundingClientRect();
                  return getComputedStyle(v).filter==='none' && width>0 && height>0 && !v.controls && !v.paused && [0.25,0.5,0.75].every(f=>
                    document.elementFromPoint(x+width*f,y+height/2)?.closest('#video-overlay'));
                }"""),(mobile,layout,selector)
        activate('#mic')
        expect(p.locator('#mic')).to_have_class('off')
    browser.close()
    print('Video overlay and blocked autoplay passed on desktop and touch')
