"""Local synthetic browser evidence, never DEV functional acceptance."""
import functools
import http.server
import threading
from playwright.sync_api import sync_playwright

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory="/fixture"))
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width, height in [(390, 844), (1440, 900)]:
            for language in ["ro", "en"]:
                page = browser.new_page(viewport={"width": width, "height": height}, reduced_motion="reduce")
                page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(f"http://127.0.0.1:{server.server_port}/") else route.abort())
                page.goto(f"http://127.0.0.1:{server.server_port}/test/rb09-browser.html?lang={language}")
                card = page.get_by_test_id("triage-card")
                card.wait_for()
                page.wait_for_function("document.querySelector('.z-card')?.dataset.density")
                page.evaluate("document.fonts.ready")
                geometry = page.evaluate("""() => {
                  const card=document.querySelector('[data-testid=triage-card]'), source=card.querySelector('.z-source'), description=card.querySelector('.z-description');
                  const rect=node=>node.getBoundingClientRect();
                  const c=rect(card), s=rect(source), d=rect(description), actions=rect(document.querySelector('.z-actions'));
                  const lh=parseFloat(getComputedStyle(description).lineHeight);
                  const clipped=[...card.children].filter(n=>n!==description&&getComputedStyle(n).display!=='none'&&rect(n).bottom>c.bottom+1).map(n=>n.className||n.tagName);
                  return {top:c.top,bottom:c.bottom,sourceBottom:s.bottom,actionBottom:actions.bottom,clipped,descriptionHeight:d.height,lineHeight:lh,cardHeight:c.height,queueHeight:rect(document.querySelector('.z-queue')).height,factsHeight:rect(document.querySelector('.z-facts')).height,overflow:card.scrollHeight-card.clientHeight};
                }""")
                print(f"RB09_FIXTURE {width}x{height} {language}: {geometry}", flush=True)
                assert not geometry["clipped"] and geometry["overflow"] <= 1, geometry
                assert geometry["sourceBottom"] <= geometry["bottom"] + 1, geometry
                ratio=geometry["descriptionHeight"]/geometry["lineHeight"]
                assert abs(ratio-round(ratio)) <= 0.06, geometry
                assert geometry["actionBottom"] <= height-(68 if width<768 else 0)+1, geometry
                if width>=1200:
                    assert geometry["top"]<=350, geometry
                    assert abs(geometry["cardHeight"]-geometry["queueHeight"])<=1 and abs(geometry["cardHeight"]-geometry["factsHeight"])<=1, geometry
                else:
                    assert page.locator(".rb-mobile-flux-heading").is_visible()
                    assert page.locator(".b-mobile-refresh").is_visible()
                trigger=page.locator(".z-info")
                # No force-click: assert that normal/connection notices do not
                # intercept the action target in the network-isolated browser.
                assert trigger.evaluate("""el => {
                  const r=el.getBoundingClientRect();
                  return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                }"""), "Mini Info is occluded"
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
                page.close()
        browser.close()
    print("RB09_SYNTHETIC_BROWSER=PASS")
finally:
    server.shutdown()
