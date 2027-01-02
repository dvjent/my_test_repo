"""Exercise chat preferences across partner changes with two local browsers."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

def check_tabs(page, selector, ratio, tabs):
    dialog=page.locator(selector)
    expect(dialog).to_be_visible()
    box=dialog.bounding_box()
    for axis in ('width','height'):
        assert abs(box[axis]-page.viewport_size[axis]*ratio)<1, box
    for tab in tabs:
        page.click('#'+tab)
        assert dialog.bounding_box()==box, tab
        assert dialog.evaluate("""d=>[d,...d.querySelectorAll('[role=tabpanel]:not([hidden]),.settings-tabs,#book-tabs')]
            .every(e=>e.scrollWidth<=e.clientWidth+1)"""), tab

def menu_settings(page, prefix, selector):
    page.click('#account-toggle')
    page.click('#menu-settings')
    expect(page.locator('#book')).to_be_hidden()
    check_tabs(page,selector,.7,[prefix+'-'+name+'-tab' for name in ('general','devices','topics','chat')])

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    a=browser.new_page(viewport=dict(width=1440,height=850))
    b=browser.new_page(viewport=dict(width=320,height=640),has_touch=True,is_mobile=True)
    url=os.environ['APP_URL']
    for p in (a,b):
        p.add_init_script("""window.tones=[];
          // Sample each notification after its gain envelope, before speaker output.
          const link=GainNode.prototype.connect;
          GainNode.prototype.connect=function(dest,...args){
            if(dest===this.context.destination){
              window.sound=this.context;
              const meter=sound.createAnalyser(), data=new Float32Array(2048);
              link.call(this,meter);
              const sample={peak:0,state:sound.state};
              tones.push(sample);
              const interval=setInterval(()=>{
                meter.getFloatTimeDomainData(data);
                for(const value of data) sample.peak=Math.max(sample.peak,Math.abs(value));
              },10);
              setTimeout(()=>clearInterval(interval),600);
            }
            return link.call(this,dest,...args)
          }
""")
        enter_chat_site(p,url)
        p.click('#open-book')
        check_tabs(p,'#book',.9,['saved','friends-tab','requests','privacy-book','recent'])
        p.click('#book-close')
        menu_settings(p,'setup','#setup-dialog')
        assert p.is_checked('#auto-next')
        slider=p.locator('#sound-volume')
        expect(slider).to_have_value('100')
        slider.press('Home')
        p.click('#disconnect-sound')
        p.click('#disconnect-sound')
        expect(p.locator('#sound-level')).to_have_text('0%')
        assert p.evaluate('tones.length')==0
        slider.scroll_into_view_if_needed()
        box=slider.bounding_box()
        x,y=box['x']+box['width']/2,box['y']+box['height']/2
        if p is a:
            p.mouse.move(box['x']+8,y)
            p.mouse.down()
            p.mouse.move(x,y,steps=8)
            expect(slider).to_have_value('50')
            assert p.evaluate('tones.length')==0
            p.mouse.up()
        else:
            p.touchscreen.tap(x,y)
        p.wait_for_function('()=>tones.length===1 && tones[0].peak>0.05 && tones[0].peak<0.095',timeout=3000)
        slider.press('End')
        p.wait_for_function('()=>tones.length===2 && tones[1].peak>0.1',timeout=3000)
        p.evaluate('tones.length=0')
        for option in ['#disconnect-sound','#chat-timer','#message-sound','#connect-sound']:
            assert not p.is_checked(option)
            p.click(option)
        p.wait_for_function('()=>tones.length===3 && tones.every(t=>t.peak>0.1)',timeout=3000)
        assert p.eval_on_selector('#setup-dialog','d=>d.scrollWidth<=d.clientWidth')
        for _ in range(5):
            slider.press('PageDown')
        expect(slider).to_have_value('50')
        p.click('#setup-done')
        p.reload()
        expect(p.locator('#sound-volume')).to_have_value('50')
        p.click('#stop')
    for p in (a,b):
        expect(p.locator('#chat-elapsed')).to_be_visible(timeout=20000)
        p.wait_for_function('()=>tones.length===1 && tones[0].peak>0.05 && tones[0].peak<0.095',timeout=3000)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    b.evaluate('sound.suspend()')
    a.fill('#message','hello')
    a.press('#message','Enter')
    expect(b.locator('.bubble')).to_have_text('hello')
    b.wait_for_function('()=>tones.length===2 && tones[1].peak>0.05 && tones[1].peak<0.095',timeout=3000)
    assert a.evaluate('tones.length')==1
    expect(b.locator('#chat-elapsed')).not_to_have_text('00:00')
    b.wait_for_selector('#stage.paired:not(.shielded)')
    b.tap('#stage')
    menu_settings(b,'live','#devices')
    b.click('#auto-next')
    b.click('#chat-timer')
    expect(b.locator('#chat-elapsed')).to_be_hidden()
    b.click('#message-sound')
    b.click('#devices-done')
    a.fill('#message','quiet')
    a.press('#message','Enter')
    expect(b.locator('.bubble').last).to_have_text('quiet')
    assert b.evaluate('tones.length')==2
    a.click('#next')
    expect(b.locator('#stop')).to_have_text('Start')
    assert b.evaluate("!document.querySelector('#local').srcObject.active")
    expect(a.locator('#search-label')).to_be_visible()
    expect(a.locator('#chat-elapsed')).to_be_hidden()
    b.wait_for_function('()=>tones.length===3 && tones[2].peak>0.05 && tones[2].peak<0.095',timeout=3000)
    assert a.evaluate('tones.length')==1
    b.click('#stop')
    expect(a.locator('#chat-elapsed')).to_be_visible(timeout=20000)
    expect(b.locator('#badge .connected')).to_be_attached(timeout=20000)
    expect(b.locator('#chat-elapsed')).to_be_hidden()
    b.click('#next')
    for p in (a,b):
        expect(p.locator('#search-label')).to_be_visible()
        expect(p.locator('#chat-elapsed')).to_be_hidden()
    a.wait_for_function('()=>tones.length===3 && tones[2].peak>0.05 && tones[2].peak<0.095',timeout=3000)
    assert b.evaluate('tones.length')==4
    browser.close()
    print('Chat settings, timer, audio, manual Next and both partner departure preferences passed')
