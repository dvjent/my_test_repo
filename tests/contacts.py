"""Run against a disposable local server with two independent browser identities."""
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site
import os

url=os.environ['APP_URL']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    a=browser.new_page(viewport=dict(width=1280,height=800))
    b=browser.new_page(viewport=dict(width=375,height=812),has_touch=True,is_mobile=True)
    errors=[]
    for p in (a,b):
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.set_default_timeout(12000)
        enter_chat_site(p,url)
        expect(p.locator('#waiting')).to_be_hidden()
        p.click('#account-toggle')
        expect(p.locator('#account-menu')).to_be_visible()
        expect(p.locator('#book')).to_be_hidden()
        expect(p.locator('#claim-signout')).to_have_count(0)
        p.click('#menu-history')
        expect(p.locator('#account-menu')).to_be_hidden()
        expect(p.locator('#remember,#allow-snapshots,#allow-cloud,#photo-choice')).to_have_count(0)
        expect(p.locator('#people')).to_be_empty()
        p.click('#privacy-book')
        for setting in ('allow-requests','allow-video','share-online'):
            expect(p.locator('#'+setting)).to_be_checked()
        p.click('#book-close')
    name=b.text_content('#my-name').split(' · ')[1]
    for p in (a,b): p.click('#stop')
    for p in (a,b): p.wait_for_selector('#partner-name')
    expect(a.locator('#partner-name span')).to_have_text(name)
    a.click('#partner-name')
    a.fill('#alias','Jen')
    a.fill('#memo','Private <b>note</b>')
    a.click('#keep')
    expect(a.locator('#partner-name span')).to_have_text('Jen')
    assert 'Jen' not in b.inner_text('body')
    b.tap('#partner-name')
    expect(b.locator('#alias')).to_have_value('')
    b.tap('#back-book')
    a.click('#open-book')
    expect(a.locator('#people .person')).to_have_count(1,timeout=12500)
    a.click('#book-close')
    for p in (a,b): p.reload()
    for p in (a,b):
        enter_chat_site(p,url)
        p.click('#stop')
    a.wait_for_selector('#partner-name em')
    expect(a.locator('#partner-name span')).to_have_text('Jen')
    a.click('#partner-name')
    expect(a.locator('#memo')).to_have_value('Private <b>note</b>')
    a.click('#back-book')
    a.click('#block-skip')
    a.wait_for_selector('#partner-name',state='hidden')
    a.click('#open-book')
    for tab in ('recent','saved'):
        a.click('#'+tab)
        expect(a.locator('#people .person')).to_have_count(0)
    assert not errors,errors
    browser.close()
    print('Connection checks passed')
