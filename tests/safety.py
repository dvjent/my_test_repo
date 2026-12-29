"""Verify age declaration, incoming blur, reveal reset and immediate block."""
import os
from playwright.sync_api import sync_playwright,expect
from age import enter_chat_site

url=os.getenv('APP_URL','http://localhost:3300')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    visitors=[]
    for width,height in [(320,640),(1280,800)]:
        p=browser.new_page(viewport={'width':width,'height':height})
        p.set_default_timeout(14000)
        p.add_init_script("""window.captures=0;
          const md=navigator.mediaDevices, capture=md.getUserMedia.bind(md);
          md.getUserMedia=c=>{captures++;return capture(c)}""")
        p.goto(url)
        p.wait_for_selector('#age-gate[open]')
        p.keyboard.press('Escape')
        assert p.is_visible('#age-gate') and p.evaluate('captures')==0
        assert p.evaluate("""()=>new Promise(resolve=>{
          const s=new WebSocket(location.origin.replace('http','ws')+'/random');
          s.onopen=()=>{s.close();resolve(false)};s.onerror=()=>resolve(true)
        })""")
        assert p.request.post(url+'/age',headers={'Origin':url}).status==403
        if width==320:
            p.click('#leave-site')
            p.wait_for_url('about:blank')
            p.goto(url)
        p.click('#confirm-age')
        p.wait_for_selector('main:not([inert])')
        p.reload()
        p.wait_for_selector('main:not([inert])')
        assert p.is_hidden('#age-gate')
        p.click('#stop')
        visitors.append(p)
    a,b=visitors
    for p in visitors:
        p.wait_for_selector('#stage.paired.shielded')
        assert p.eval_on_selector('#remote',"v=>getComputedStyle(v).filter.includes('blur') && v.disablePictureInPicture")
        assert p.eval_on_selector('#local',"v=>getComputedStyle(v).filter==='none'")
        for layout in ['split','stacked','pip']:
            p.click('#layouts [data-layout='+layout+']')
            p.locator('#reveal').click(trial=True,timeout=2500)
            assert p.eval_on_selector('#reveal',"""el=>{
              const v=document.querySelector('#remote').getBoundingClientRect(),b=el.getBoundingClientRect();
              return b.left>=v.left && b.right<=v.right && b.top>=v.top && b.bottom<=v.bottom;
            }""")
        if os.getenv('SAFETY_SCREENSHOTS'):
            p.screenshot(path='/tmp/safety-'+str(p.viewport_size['width'])+'.png')
    a.click('#reveal')
    expect(a.locator('#remote')).to_have_css('filter','none')
    expect(b.locator('#reveal')).to_be_visible()
    a.click('#block-skip')
    expect(a.locator('#notice')).to_have_text('Partner blocked')
    for p in visitors:
        p.wait_for_selector('#search-label')
        p.click('#stop')
    for p in visitors:p.click('#stop')
    expect(a.locator('#waiting')).to_have_text('2')
    b.click('#stop')
    c=browser.new_page()
    enter_chat_site(c,url)
    c.click('#stop')
    a.wait_for_selector('#stage.paired.shielded')
    expect(a.locator('#reveal')).to_be_visible()
    print('Age gate, media permissions, reveal, block and rematch passed')
