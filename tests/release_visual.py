"""Release-only synthetic visual evidence; no private data or external navigation."""
import json, os, pathlib, subprocess, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=pathlib.Path(os.environ["PAYPOWER_VISUAL_OUT"])
OUT.mkdir(parents=True,exist_ok=True)
server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(40):
        try:
            with urllib.request.urlopen('http://127.0.0.1:8765/',timeout=1) as r:
                if r.status==200: break
        except OSError: time.sleep(.1)
    else: raise RuntimeError('Local synthetic host unavailable')
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        assert browser.version=='159.0.8154.6',browser.version
        print('BROWSER_IDENTITY',browser.version)
        for name,viewport in [('desktop',{'width':1280,'height':900}),('mobile',{'width':390,'height':844})]:
            ctx=browser.new_context(viewport=viewport,color_scheme='light')
            errors=[];external=[]
            page=ctx.new_page()
            page.on('pageerror',lambda e: errors.append(str(e)))
            def guard(route):
                if route.request.url.startswith('http://127.0.0.1:8765/') or route.request.url.startswith('blob:'):
                    route.continue_()
                else:
                    external.append(route.request.url);route.abort()
            ctx.route('**/*',guard)
            page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
            nav=page.get_by_role('navigation',name='Workspace sections')
            nav.get_by_role('button',name='Workspace',exact=True).click()
            page.locator('#file').set_input_files(ROOT/'docs/examples/synthetic-records.json')
            expect(page.locator('#preview p:not(.warn)')).to_have_text('9 new records · 0 duplicates · 0 conflicts · 3 cards')
            page.screenshot(path=str(OUT/f'{name}-workspace.png'),full_page=True)
            page.locator('#commit').click()
            expect(page.locator('#notice')).to_have_text('Imported 9 new records; 0 duplicates skipped.')
            for view in ['Overview','Planner','Records']:
                nav.get_by_role('button',name=view,exact=True).click()
                expect(page.locator('#'+view.lower())).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(name,view)
                page.screenshot(path=str(OUT/f'{name}-{view.lower()}.png'),full_page=True)
            assert not errors,errors
            assert not external,external
            ctx.close()
        browser.close()
    print('PASS: eight synthetic screenshots; desktop/mobile layout; zero external requests/page errors')
finally:
    server.terminate();server.wait(timeout=5)
