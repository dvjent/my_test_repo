"""Simulate the trusted local proxy for two callers without sending real IPs."""
from age import enter_chat_site
from playwright.sync_api import sync_playwright,expect
import os

url=os.getenv('APP_URL','http://localhost:3300')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    def join(ip,width,height):
        page=browser.new_page(viewport={'width':width,'height':height},extra_http_headers={'X-Real-IP':ip})
        enter_chat_site(page,url)
        page.click('#setup-gear')
        page.click('#setup-topics-tab')
        page.click('#open-filters')
        for code in ['IN','CN','IL','CO']:
            page.select_option('#destination',code)
        page.select_option('#destination','GB' if width==1440 else 'US')
        page.uncheck('#worldwide')
        page.click('#preferences .row button:last-child')
        page.click('#setup-done')
        page.click('#stop')
        return page
    a=join('2001:4860:4860::8888',1440,900)
    b=join('81.2.69.142',320,568)
    for page,code in [(a,'GB'),(b,'US')]:
        expect(page.locator('#badge')).to_have_text('Connected',timeout=15000)
        flag=page.locator('#badge img')
        expect(flag).to_have_attribute('src','/flags/'+code+'.svg')
        page.wait_for_function("document.querySelector('#badge img')?.naturalWidth>0")
        assert page.is_visible('header > #badge img')
        assert page.locator('header > #badge .quality').count()==0
    a.click('#next')
    for page in (a,b):
        expect(page.locator('#badge img')).to_have_count(0)
    a.click('#stop')
    b.click('#stop')
    a.click('#setup-gear')
    a.click('#setup-topics-tab')
    a.click('#open-filters')
    expect(a.locator('#country')).to_have_text('Automatic · United States')
    expect(a.locator('select#country')).to_have_count(0)
    a.click('#reset-filters')
    b.click('#setup-gear')
    b.click('#setup-topics-tab')
    b.click('#open-filters')
    b.click('#reset-filters')
    b.click('#preferences .row button:last-child')
    b.click('#setup-done')
    expect(a.locator('#hide-country')).to_have_count(0)
    a.click('#preferences .row button:last-child')
    a.click('#setup-done')
    a.click('#stop')
    b.click('#stop')
    expect(b.locator('#badge')).to_have_text('Connected',timeout=15000)
    expect(b.locator('#badge img')).to_have_attribute('src','/flags/US.svg')
    a.click('#stop')
    a.click('#stop')
    expect(b.locator('#search-label')).to_be_visible()
    b.click('#stop')
    a.set_extra_http_headers({'X-Real-IP':'80.12.0.1'})
    b.set_extra_http_headers({'X-Real-IP':'80.128.0.1'})
    for page,country in [(a,'France'),(b,'Germany')]:
        page.click('#setup-gear')
        page.click('#setup-topics-tab')
        page.click('#open-filters')
        expect(page.locator('#country')).to_have_text('Automatic · '+country)
        page.click('#preferences .row button:last-child')
        page.click('#setup-done')
        page.click('#stop')
    for page,code in [(a,'DE'),(b,'FR')]:
        expect(page.locator('#badge img')).to_have_attribute('src','/flags/'+code+'.svg',timeout=15000)
    print('Reconnected France/Germany OK')
    print('Desktop and mobile partner flags, Next cleanup and automatic display passed')
    browser.close()
