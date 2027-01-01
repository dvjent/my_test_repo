"""Use a disposable local server and two synthetic camera streams."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

url=os.environ['APP_URL']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    a=browser.new_page(viewport=dict(width=1280,height=800))
    b=browser.new_page(viewport=dict(width=375,height=812),has_touch=True,is_mobile=True)
    errors=[]
    def entry(page):
        return page.evaluate("JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.startsWith('hello.contacts.'))]).recent[0]")
    for p in (a,b):
        p.set_default_timeout(20000)
        p.on('dialog',lambda d:d.accept())
        p.on('pageerror',lambda e:errors.append(str(e)))
        enter_chat_site(p,url)
        p.click('#open-book')
        expect(p.locator('#remember')).to_have_count(0)
        p.click('#book-close')
        p.click('#stop')
    for p in (a,b):
        p.wait_for_selector('#partner-name')
        p.click('#open-book')
        p.wait_for_selector('.carousel img')
    before=[entry(p) for p in (a,b)]
    b.tap('.history-star')
    b.tap('#book-close')
    a.click('#people [data-action=send]')
    b.tap('#open-book.has-requests')
    b.tap('[data-action=accept]')
    a.click('#friends-tab')
    a.click('#people .person')
    a.click('[data-action=remove]')
    a.wait_for_selector('#friend-action [data-action=remove]',state='detached')
    print('Removed friendship',flush=True)
    for p in (a,b): p.goto('about:blank')
    for p in (a,b):
        enter_chat_site(p,url)
        p.click('#stop')
    for p in (a,b): p.wait_for_selector('#partner-name')
    # Simulate remote video temporarily unavailable at the ten-second mark.
    a.evaluate("document.querySelector('#remote').srcObject.getVideoTracks()[0].enabled=false")
    for p,old in zip((a,b),before):
        for _ in range(100):
            if entry(p)['time']!=old['time']: break
            p.wait_for_timeout(200)
        assert entry(p)['time']!=old['time']
    a.wait_for_timeout(1000)
    assert entry(a).get('photo')==before[0]['photo'], 'Lost the previous frame'
    a.evaluate("document.querySelector('#remote').srcObject.getVideoTracks()[0].enabled=true")
    for p,old in zip((a,b),before):
        p.click('#open-book')
        for _ in range(40):
            if entry(p).get('photo') and entry(p)['photo']!=old['photo']: break
            p.wait_for_timeout(250)
        assert entry(p).get('photo') and entry(p)['photo']!=old['photo'], 'No fresh rematch photo'
        expect(p.locator('#people img')).to_have_count(1)
    b.tap('#saved')
    assert b.locator('#people img').get_attribute('src')==entry(b)['photo']
    assert not errors,errors
    browser.close()
    print('Rematch photos passed')
