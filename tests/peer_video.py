"""Verify the actual decoded camera feed on each side of a shared-IP match."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from age import enter_chat_site

with TemporaryDirectory() as tmp, sync_playwright() as pw:
    pages=[]
    def start(context):
        page=context.new_page()
        enter_chat_site(page,os.environ['APP_URL'])
        expect(page.locator('#layouts')).to_be_hidden()
        page.click('#stop')
        page.wait_for_selector('#controls:not(.idle)')
        page.click('#stage')
        page.click('#layouts [data-layout=stacked]')
        return page
    for color, yuv, width in [('red',(81,90,240),1100),('blue',(41,240,110),375)]:
        camera=Path(tmp)/(color+'.y4m')
        frame=b''.join(bytes([value])*size for value,size in zip(yuv,[76800,19200,19200]))
        camera.write_bytes(b'YUV4MPEG2 W320 H240 F15:1 Ip A1:1 C420jpeg\n'+(b'FRAME\n'+frame)*15)
        browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
            args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
                  '--use-file-for-fake-video-capture='+str(camera)])
        context=browser.new_context(viewport={'width':width,'height':800},
                              extra_http_headers={'X-Real-IP':'80.12.0.1'})
        pages.append(start(context))
        if color=='red':
            duplicate=start(context)
            expect(duplicate.locator('#waiting')).to_have_text('2',timeout=10000)
    expect(pages[1].locator('#badge')).to_have_text('Connected',timeout=20000)
    expect(pages[1].locator('#waiting')).to_have_text('1')
    if duplicate.is_enabled('#next'):
        pages[0],duplicate=duplicate,pages[0]
    expect(duplicate.locator('#search-label')).to_be_visible()
    duplicate.close()
    for attempt in range(2):
        for page,red in zip(pages,[True,False]):
            expect(page.locator('#badge')).to_have_text('Connected',timeout=15000)
            page.wait_for_function("""red=>{
              const ctx=document.createElement('canvas').getContext('2d');
              function isColor(id,wantRed){
                const video=document.getElementById(id);
                if(video.readyState<2) return false;
                ctx.drawImage(video,0,0,1,1);
                const [r,g,b]=ctx.getImageData(0,0,1,1).data;
                return wantRed?r-b>120:b-r>120;
              }
              return isColor('local',red) && isColor('remote',!red);
            }""",arg=red,timeout=10000)
        print('Distinct local and partner frames verified')
        if not attempt:
            pages[0].click('#stop')
            pages[0].get_by_role('button',name='Really?',exact=True).click()
            expect(pages[1].locator('#search-label')).to_be_visible()
            pages[0].click('#stop')
    for page in pages:
        page.context.browser.close()
