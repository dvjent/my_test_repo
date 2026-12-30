"""Exercise chat preferences across partner changes with two local browsers."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    a=browser.new_page(viewport=dict(width=1440,height=850))
    b=browser.new_page(viewport=dict(width=320,height=640),has_touch=True,is_mobile=True)
    url=os.environ['APP_URL']
    for p in (a,b):
        p.add_init_script("""window.tones=[];
          const play=OscillatorNode.prototype.start;
          OscillatorNode.prototype.start=function(...args){
            tones.push(this.context.state); return play.apply(this,args)
          }""")
        enter_chat_site(p,url)
        p.click('#setup-gear')
        p.click('#setup-chat-tab')
        assert p.is_checked('#auto-next')
        for option in ['#chat-timer','#message-sound','#connect-sound']:
            assert not p.is_checked(option)
            p.click(option)
        assert p.eval_on_selector('#setup-dialog','d=>d.scrollWidth<=d.clientWidth')
        p.click('#setup-done')
        p.reload()
        p.click('#stop')
    for p in (a,b):
        expect(p.locator('#chat-elapsed')).to_be_visible(timeout=20000)
        assert p.evaluate('tones')==['running']
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    a.fill('#message','hello')
    a.press('#message','Enter')
    expect(b.locator('.bubble')).to_have_text('hello')
    assert b.evaluate('tones.length')==2 and a.evaluate('tones.length')==1
    expect(b.locator('#chat-elapsed')).not_to_have_text('00:00')
    b.tap('#stage')
    b.tap('#open-devices')
    b.click('#live-chat-tab')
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
    b.click('#stop')
    expect(a.locator('#chat-elapsed')).to_be_visible(timeout=20000)
    expect(b.locator('#badge .connected')).to_be_attached(timeout=20000)
    expect(b.locator('#chat-elapsed')).to_be_hidden()
    b.click('#next')
    for p in (a,b):
        expect(p.locator('#search-label')).to_be_visible()
        expect(p.locator('#chat-elapsed')).to_be_hidden()
    browser.close()
    print('Chat settings, timer, audio, manual Next and both partner departure preferences passed')
