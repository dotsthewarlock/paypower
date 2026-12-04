"""Local Chromium acceptance checks. Synthetic fixture only; no external network."""
import contextlib, json, os, pathlib, subprocess, tempfile, time
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
fixture=ROOT/'docs/examples/synthetic-records.json'
with tempfile.TemporaryDirectory() as temp:
    tmp=pathlib.Path(temp); bad=tmp/'invalid.json';bad.write_text('{"schema_version":"1.0.0","cards":[],"records":[],"email":"not-allowed"}')
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
            ctx=browser.new_context(viewport={'width':1280,'height':900},accept_downloads=True)
            page=ctx.new_page();errors=[];external=[]
            page.on('pageerror',lambda err:errors.append(str(err)))
            page.on('request',lambda req:external.append(req.url) if not req.url.startswith('http://127.0.0.1:8765/') and not req.url.startswith('blob:') else None)
            page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
            page.get_by_text('No records yet.',exact=False).wait_for()
            page.get_by_role('button',name='Workspace').click();page.locator('#file').set_input_files(fixture)
            page.get_by_text('9 new records',exact=False).wait_for();page.get_by_role('button',name='Merge import').click();page.get_by_text('Imported 9 new records',exact=False).wait_for()
            page.get_by_role('button',name='Overview').click();page.get_by_text('$998.05',exact=False).wait_for();page.get_by_text('Matched pairs',exact=True).wait_for();page.get_by_text('1 reconciliation warning(s)',exact=False).wait_for()
            assert page.locator('#overview .amount').count()==3
            page.get_by_role('button',name='Workspace').click();page.locator('#file').set_input_files(fixture);page.get_by_text('0 new records · 9 duplicates',exact=False).wait_for();page.get_by_role('button',name='Merge import').click();page.get_by_text('Imported 0 new records',exact=False).wait_for()
            page.locator('#file').set_input_files(bad);page.get_by_text('Import rejected',exact=False).wait_for();assert page.locator('#commit').is_disabled()
            page.get_by_role('button',name='Export JSON').click()
            # Check browser download and actual exported payload on a second click.
            with page.expect_download() as d:page.get_by_role('button',name='Export JSON').click()
            exported=json.loads(pathlib.Path(d.value.path()).read_text());assert len(exported['records'])==9
            page.get_by_role('button',name='Planner').click();page.get_by_role('button',name='Confirm match').click();page.get_by_text('Resolution saved.',exact=True).wait_for()
            page.get_by_role('button',name='Records').click();assert page.locator('#records tbody tr').count()==9
            page.get_by_label('Filter card').select_option('new-A');assert page.locator('#records tbody tr').count()==6
            page.get_by_role('button',name='Planner').click();page.get_by_label('Scheduled execution ISO timestamp with offset').fill('2027-06-01T15:00:00-04:00');page.get_by_role('button',name='Save plan').click();page.get_by_text('Plan stored locally',exact=False).wait_for()
            page.reload(wait_until='networkidle');page.get_by_text('$998.05',exact=False).wait_for();page.get_by_role('button',name='Records').click();assert page.locator('#records tbody tr').count()==10
            page.get_by_role('button',name='Overview').click();page.screenshot(path=str(tmp/'desktop.png'),full_page=True)
            page.set_viewport_size({'width':390,'height':844});page.get_by_role('button',name='Overview').click();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.get_by_role('button',name='Records').click();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.get_by_role('button',name='Planner').click();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(tmp/'mobile.png'),full_page=True)
            assert not errors,errors;assert not external,external
            # Explicit storage quota failure simulation: unchanged persistent state.
            page.get_by_role('button',name='Workspace').click();page.locator('#file').set_input_files(fixture);page.get_by_text('0 new records · 9 duplicates',exact=False).wait_for();before=page.evaluate("localStorage.getItem('paypower.jsonfirst.v1')")
            page.evaluate("Storage.prototype.setItem = function(){throw new DOMException('Quota','QuotaExceededError')}")
            page.get_by_role('button',name='Merge import').click();page.get_by_text('Import not saved:',exact=False).wait_for();assert page.evaluate("localStorage.getItem('paypower.jsonfirst.v1')")==before
            print('PASS: Chromium desktop/mobile, preview/merge, idempotence, malformed rejection, export bytes, manual reconciliation, plan persistence, card filter, responsive overflow, quota rollback, zero external requests/page errors')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
