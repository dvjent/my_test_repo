def enter_chat_site(page,url):
    page.goto(url)
    page.locator('#age-gate[open], main:not([inert])').first.wait_for()
    if page.is_visible('#age-gate'):
        page.check('#read-terms')
        page.click('#confirm-age')
    page.wait_for_selector('main:not([inert])')
