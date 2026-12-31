"""Check video hit targets and the custom blocked-autoplay fallback."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

url=os.getenv('APP_URL','http://localhost:3300')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    pages=[]
    for mobile in (False,True):
        p=browser.new_page(viewport=dict(width=390,height=844) if mobile else dict(width=1280,height=800),
                           has_touch=mobile,is_mobile=mobile)
        p.set_default_timeout(14000)
        enter_chat_site(p,url)
        p.evaluate("""()=>{
          const video=document.querySelector('#remote');
          video.autoplay=false;
          video.play=()=>{
            delete video.play;
            return Promise.reject(new DOMException('Autoplay blocked','NotAllowedError'));
          };
        }""")
        p.click('#stop')
        pages.append(p)
    for p in pages:
        p.wait_for_selector('#video-overlay #play-remote')
        assert not p.locator('video[controls]').count()
        p.click('#play-remote')
        expect(p.locator('#play-remote')).to_be_hidden()
    for mobile,p in enumerate(pages):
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
                  return !v.controls && !v.paused && [0.25,0.5,0.75].every(f=>
                    document.elementFromPoint(x+width*f,y+height/2)?.closest('#video-overlay'));
                }"""),(mobile,layout,selector)
        activate('#mic')
        expect(p.locator('#mic')).to_have_class('off')
    browser.close()
    print('Video overlay and blocked autoplay passed on desktop and touch')
