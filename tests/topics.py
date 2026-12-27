"""Check topic editing, preference, fallback and privacy with three browsers."""
import os
from playwright.sync_api import sync_playwright,expect

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    def page(width,topics):
        p=browser.new_page(viewport={'width':width,'height':780})
        p.goto(os.getenv('APP_URL','http://localhost:3300'))
        for topic in topics:
            p.fill('#topic',topic)
            p.press('#topic','Enter')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        return p
    a=page(320,[' Music ','MUSIC','Food','travel','rock climbing','games'])
    expect(a.locator('#chips button')).to_have_count(5)
    a.fill('#topic','cooking')
    a.click('#topic-entry button')
    expect(a.locator('#topic-error')).to_contain_text('Remove')
    for key in ['games','travel','rock climbing']:
        a.get_by_role('button',name='Remove '+key).click()
    a.click('#topic-entry button')
    expect(a.locator('#chips button')).to_have_count(3)
    b=page(1100,['books'])
    c=page(375,['food','music','sports'])
    for count,p in enumerate([a,b,c],1):
        p.click('#stop')
        if count<3: expect(p.locator('#waiting')).to_have_text(str(count))
    for p in [a,c]:
        expect(p.locator('#shared')).to_have_text('In common · food · music',timeout=10000)
    expect(b.locator('#next')).to_be_disabled()
    c.click('#next')
    expect(c.locator('#shared')).to_be_empty()
    expect(b.locator('#next')).to_be_enabled(timeout=12000)
    expect(b.locator('#shared')).to_be_empty()
    a.click('#stop')
    expect(a.locator('#chips button')).to_have_count(3)
    print('Topics, limits, shared-only disclosure, Next, fallback and Stop passed')
    for p in [a,b,c]: p.close()
    a,b=page(375,[]),page(1100,[])
    for p,home,destination,gender,seeking in [(a,'CA','GB','Man','Woman'),(b,'US','CA','Woman','Man')]:
        p.click('#open-filters')
        for key,value in zip(['country','destination','gender','seeking'],[home,destination,gender,seeking]):
            p.select_option('#'+key,value)
        p.click('#preferences button:last-child')
    a.click('#stop')
    expect(a.locator('#waiting')).to_have_text('1')
    b.click('#stop')
    expect(a.locator('#waiting')).to_have_text('2')
    expect(a.locator('#next')).to_be_disabled()
    expect(a.locator('#next')).to_be_enabled(timeout=10000)
    expect(a.locator('#shared')).to_be_empty()
    a.click('#stop')
    a.click('#open-filters')
    expect(a.locator('#destination')).to_have_value('GB')
    a.click('#reset-filters')
    expect(a.locator('#destination')).to_have_value('')
    print('Country fallback, mutual gender preferences, Stop and reset passed')
    browser.close()
