"""Synthetic real application components; never live DEV acceptance."""
import functools
import http.server
import threading
from playwright.sync_api import sync_playwright

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory="/fixture"))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE=f"http://127.0.0.1:{server.server_port}/"

def open_fixture(browser,width=390,height=844,language="en",online=True,scenario="terminal",stress=False,delay="fast",pending=False):
    page=browser.new_page(viewport={"width":width,"height":height},reduced_motion="reduce")
    # Explicit simulated connectivity independent of Docker's network namespace;
    # all transport responses are synthetic and all non-loopback routes blocked.
    page.add_init_script(f"window.__fixtureOnline={str(online).lower()}; Object.defineProperty(navigator,'onLine',{{configurable:true,get:()=>window.__fixtureOnline}});")
    page.route("**/*",lambda route:route.continue_() if route.request.url.startswith(BASE) else route.abort())
    page.goto(BASE+f"test/rb09-browser.html?lang={language}&scenario={scenario}&stress={int(stress)}&delay={delay}&pending={int(pending)}")
    page.evaluate("document.fonts.ready")
    return page

def card_ready(page):
    card=page.get_by_test_id("triage-card")
    card.wait_for(timeout=5000)
    page.wait_for_function("document.querySelector('[data-testid=triage-card]')?.dataset.density")
    return card

def hit(locator):
    assert locator.evaluate("""el=>{const r=el.getBoundingClientRect();return r.width>=44&&r.height>=44&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}"""), f"Occluded/small target {locator}"

def geometry(page,width,height,language,online,stress):
    card_ready(page)
    page.evaluate("Promise.all([document.fonts.load('600 24px Space Grotesk'),document.fonts.load('400 14px Inter')])")
    page.wait_for_function("document.fonts.check('600 24px Space Grotesk') && document.fonts.check('400 14px Inter')")
    g=page.evaluate("""() => {
      const card=document.querySelector('[data-testid=triage-card]'), source=card.querySelector('.z-source'), description=card.querySelector('.z-description');
      const rect=node=>node.getBoundingClientRect(), c=rect(card), s=rect(source), d=rect(description), actions=rect(document.querySelector('.z-actions'));
      const lh=parseFloat(getComputedStyle(description).lineHeight);
      const clipped=[...card.children].filter(n=>n!==description&&getComputedStyle(n).display!=='none'&&rect(n).bottom>c.bottom+1).map(n=>n.className||n.tagName);
      const nav=document.querySelector('.b-bottom-nav');
      return {top:c.top,bottom:c.bottom,sourceBottom:s.bottom,actionBottom:actions.bottom,clipped,descriptionHeight:d.height,lineHeight:lh,cardHeight:c.height,queueHeight:rect(document.querySelector('.z-queue')).height,factsHeight:rect(document.querySelector('.z-facts')).height,overflow:card.scrollHeight-card.clientHeight,navTop:rect(nav).height?rect(nav).top:innerHeight,fontCount:[...document.fonts].filter(f=>f.status==='loaded'&&(f.family.includes('Inter')||f.family.includes('Space Grotesk'))).length,toolbarHeight:rect(document.querySelector('.rb-toolbar')).height};
    }""")
    print(f"RB09_REAL_CHROME {width}x{height} {language} online={online} stress={stress}: {g}",flush=True)
    assert g["fontCount"]>=2,g
    for selector in [".z-card-head","h2",".z-chips",".z-eligibility",".z-why",".z-source",".z-description"]:
        assert page.locator("[data-testid=triage-card] "+selector).is_visible(), (selector,g)
    assert not g["clipped"] and g["overflow"]<=1,g
    assert g["sourceBottom"]<=g["bottom"]+1,g
    ratio=g["descriptionHeight"]/g["lineHeight"]
    assert abs(ratio-round(ratio))<=0.06 and round(ratio)>=2,g
    assert g["actionBottom"]<=g["navTop"]+1,g
    if width>=1200:
        assert g["top"]<=350,g
        assert abs(g["cardHeight"]-g["queueHeight"])<=1 and abs(g["cardHeight"]-g["factsHeight"])<=1,g
    else:
        assert page.locator(".rb-mobile-flux-heading").is_visible()
        assert page.locator(".b-mobile-refresh").is_visible()
    for name in [".z-hide",".z-info",".z-details",".z-save"]:
        hit(page.locator(name))
    trigger=page.locator(".z-info")
    trigger.click()
    dialog=page.get_by_role("dialog")
    dialog.wait_for()
    assert "5/5 · 30%" in dialog.inner_text() and "3/5 · 20%" in dialog.inner_text()
    assert len(dialog.inner_text().split())<=80
    page.keyboard.press("Escape")
    assert not dialog.is_visible() and trigger.evaluate("(el)=>document.activeElement===el")
    page.keyboard.press("i")
    dialog.wait_for()
    dialog.locator("header button").click()
    assert not dialog.is_visible() and trigger.evaluate("(el)=>document.activeElement===el")
    assert page.evaluate("window.__rb09Requests.length") == 0, "terminal seed must not prefetch"

try:
    with sync_playwright() as p:
        browser=p.chromium.launch()
        for i in range(50):
            page=open_fixture(browser,language="ro" if i%2 else "en",online=i%4<2)
            card=card_ready(page)
            assert "Senior Project Manager" in card.locator("h2").inner_text()
            assert not page.locator(".z-end").is_visible()
            assert page.evaluate("window.__rb09Requests.length") == 0
            page.close()
        print("RB09_N8_TERMINAL_50=PASS",flush=True)
        for i in range(50):
            page=open_fixture(browser,language="ro" if i%2 else "en",scenario="continuation",delay="slow" if i%4<2 else "fast")
            card=card_ready(page)
            page.wait_for_function("window.__rb09Requests.length===1")
            assert "Senior Project Manager" in card.locator("h2").inner_text()
            page.keyboard.press("ArrowRight")
            page.wait_for_function("document.querySelector('[data-testid=triage-card] h2')?.textContent==='Second card'")
            page.keyboard.press("ArrowRight")
            page.wait_for_function("document.querySelector('[data-testid=triage-card] h2')?.textContent==='Third card'")
            assert page.evaluate("window.__rb09Requests") == ["cursor-2"]
            page.close()
        print("RB09_N8_CONTINUATION_50=PASS",flush=True)
        for scenario in ["empty","provisional"]:
            page=open_fixture(browser,scenario=scenario)
            if scenario=="empty":
                page.locator(".z-end").wait_for()
                assert page.evaluate("window.__rb09Requests.length")==0
            else:
                card_ready(page)
                assert page.evaluate("window.__rb09Requests")==[None]
            page.close()
        print("RB09_N8_EMPTY_PROVISIONAL=PASS",flush=True)
        for width,height in [(390,844),(1440,900)]:
            for language in ["ro","en"]:
                for online in [True,False]:
                    for stress in [False,True]:
                        page=open_fixture(browser,width,height,language,online,stress=stress,pending=not online)
                        geometry(page,width,height,language,online,stress)
                        page.close()
        print("RB09_GEOMETRY_16=PASS",flush=True)
        page=open_fixture(browser,online=False,scenario="offline-continuation")
        card_ready(page)
        assert page.evaluate("window.__rb09Requests.length")==0
        page.evaluate("window.__fixtureOnline=true;window.dispatchEvent(new Event('online'))")
        page.wait_for_function("window.__rb09Requests.length===1")
        assert "Senior Project Manager" in page.locator("[data-testid=triage-card] h2").inner_text()
        page.close()
        page=open_fixture(browser,scenario="retry")
        card_ready(page)
        retry=page.locator(".z-retry")
        retry.wait_for()
        hit(retry)
        retry.click()
        page.wait_for_function("window.__rb09Requests.length===2")
        page.close()
        page=open_fixture(browser,online=False,scenario="continuation",stress=True,pending=True)
        card_ready(page)
        page.locator(".z-hide").click()
        undo=page.locator(".z-snackbar button")
        undo.wait_for()
        hit(undo)
        for name in [".z-hide",".z-info",".z-details",".z-save"]:
            hit(page.locator(name))
        undo.click()
        assert page.evaluate("window.__rb09Patches.length")==2
        page.close()
        browser.close()
    print("RB09_SYNTHETIC_BROWSER=PASS")
finally:
    server.shutdown()
