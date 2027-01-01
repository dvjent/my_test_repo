"""Run only with a disposable local server and synthetic video."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    desktop=browser.new_page(viewport=dict(width=1280,height=800))
    mobile=browser.new_page(viewport=dict(width=360,height=760),has_touch=True,is_mobile=True)
    errors=[]
    def unexpected(d):
        errors.append(d.message)
        d.dismiss()
    for p in (desktop,mobile):
        p.set_default_timeout(15000)
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.on('dialog',unexpected)
        enter_chat_site(p,os.environ['APP_URL'])
        p.click('#open-book')
        expect(p.locator('#remember')).to_have_count(0)
        p.click('#book-close')
    # A previously disabled Recent list starts empty and records new matches.
    desktop.evaluate("""()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('hello.contacts.'));
        const data=JSON.parse(localStorage[key]);data.enabled=false;localStorage[key]=JSON.stringify(data)}""")
    for p in (desktop,mobile): p.click('#stop')
    for p in (desktop,mobile): p.wait_for_selector('#partner-name')
    count="JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.startsWith('hello.contacts.'))]).recent.length"
    for p in (desktop,mobile): assert p.evaluate(count)==0
    for p in (desktop,mobile):
        for _ in range(80):
            if p.evaluate(count)==1: break
            p.wait_for_timeout(200)
        assert p.evaluate(count)==1
        expect(p.locator('#book')).to_be_hidden()
        p.click('#open-book')
        expect(p.locator('.carousel .person img')).to_have_count(1)
        for state in ('true','false','true'):
            p.click('.history-star')
            expect(p.locator('.history-star')).to_have_attribute('aria-pressed',state)
            expect(p.locator('#contact-form')).to_be_hidden()
        p.click('#saved')
        expect(p.locator('#people .person')).to_have_count(1)
        expect(p.locator('#people img')).to_have_count(1)
        p.click('#requests')
        expect(p.locator('#people .person')).to_have_count(0)
    # First request after a new match. Privacy changes must still apply.
    desktop.click('#privacy-book')
    def toggle_requests():
        with desktop.expect_response(lambda r:r.url.endswith('/friends') and r.request.method=='POST') as changed:
            desktop.click('#allow-requests')
        assert changed.value.ok
    toggle_requests()
    mobile.remove_listener('dialog',unexpected)
    mobile.on('dialog',lambda d:d.accept())
    mobile.tap('#recent')
    mobile.tap('#people [data-action=send]')
    expect(mobile.locator('#people')).to_contain_text('Friend requests unavailable')
    expect(mobile.locator('#people [data-action=send]')).to_have_count(0)
    mobile.tap('#saved')
    expect(mobile.locator('#people [data-action=send]')).to_have_count(0)
    mobile.tap('#book-close')
    toggle_requests()
    mobile.tap('#open-book')
    mobile.tap('#people [data-action=send]')
    expect(mobile.locator('#people')).to_contain_text('Request pending')
    desktop.click('#requests')
    expect(desktop.locator('#people .person')).to_have_count(1)
    assert not errors,errors
    browser.close()
    print('Automatic two-way history and private stars passed')
