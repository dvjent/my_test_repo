"""Disposable local server, independent guest profiles and synthetic camera frames."""
import os
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

url=os.environ['APP_URL']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    desktop=browser.new_context(viewport=dict(width=1280,height=800)).new_page()
    mobile=browser.new_context(viewport=dict(width=360,height=760),has_touch=True,is_mobile=True).new_page()
    errors=[]
    def save(page):
        page.click('#partner-name')
        page.click('#keep')
        expect(page.locator('#book')).to_be_hidden()
        page.click('#open-book')
        page.click('#saved')
        page.wait_for_selector('#people .person')

    def privacy(page):
        settings=page.context.new_page()
        settings.goto(url.rstrip('/')+'/privacy#snapshots')
        with settings.expect_response(lambda r:r.url.endswith('/friends') and r.request.method=='POST') as response:
            settings.click('#prevent-frames')
        assert response.value.ok
        settings.close()
        page.click('#book-close')

    for p in (desktop,mobile):
        p.set_default_timeout(15000)
        p.on('pageerror', lambda e:errors.append(str(e)))
        p.on('request', lambda r:errors.append('photo uploaded') if 'data:image/jpeg' in (r.post_data or '') else None)
        enter_chat_site(p,url)
    desktop.click('#open-book')
    desktop.click('#privacy-book')
    privacy(desktop)
    for p in (desktop,mobile): p.click('#stop')
    for p in (desktop,mobile): p.wait_for_selector('#partner-name')
    for p in (desktop,mobile): p.wait_for_selector('#stage.paired:not(.shielded)')
    save(mobile)
    expect(mobile.locator('#people img')).to_have_count(0)
    mobile.click('#book-close')
    save(desktop)
    desktop.wait_for_selector('#people img')
    assert desktop.locator('#people img').evaluate('img=>img.naturalWidth===96 && img.naturalHeight===96')
    desktop.click('#privacy-book')
    privacy(desktop)
    save(mobile)
    mobile.wait_for_selector('#people img')
    assert mobile.evaluate("document.querySelector('#people').scrollWidth<=document.querySelector('#people').clientWidth")
    mobile.tap('#people .person')
    mobile.uncheck('#keep-photo')
    mobile.tap('#keep')
    expect(mobile.locator('#people img')).to_have_count(0)
    desktop.click('#open-book')
    desktop.click('#privacy-book')
    privacy(desktop)
    mobile.tap('#book-close')
    save(mobile)
    expect(mobile.locator('#people img')).to_have_count(0)
    assert not errors,errors
    browser.close()
    print('Snapshot, removal and opt-out checks passed')
