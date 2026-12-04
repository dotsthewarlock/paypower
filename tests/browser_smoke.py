"""Local Chromium acceptance checks. Synthetic fixture only; no external network."""
import contextlib, json, os, pathlib, subprocess, tempfile, time
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
fixture=ROOT/'docs/examples/synthetic-records.json'
with tempfile.TemporaryDirectory() as temp:
    tmp=pathlib.Path(temp); visual=pathlib.Path(os.getenv('PAYPOWER_VISUAL_OUT',temp));visual.mkdir(parents=True,exist_ok=True); bad=tmp/'invalid.json';bad.write_text('{"schema_version":"1.0.0","cards":[],"records":[],"email":"not-allowed"}')
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
            ctx=browser.new_context(viewport={'width':1280,'height':900},accept_downloads=True)
            page=ctx.new_page();errors=[];external=[]
            page.on('pageerror',lambda err:errors.append(str(err)))
            page.on('request',lambda req:external.append(req.url) if not req.url.startswith('http://127.0.0.1:8765/') and not req.url.startswith('blob:') else None)
            nav=page.get_by_role('navigation',name='Workspace sections')
            overview=page.locator('#overview');planner=page.locator('#planner');records=page.locator('#records');workspace=page.locator('#workspace')
            notice=page.locator('#notice');preview=workspace.locator('#preview')
            replacement=overview.locator('.card').filter(has=page.get_by_role('heading',name='Demo-A / •5678',exact=True))
            transfer=overview.locator('.card').filter(has=page.get_by_role('heading',name='Transfer evidence',exact=True))
            pending=planner.locator('.card').filter(has=page.get_by_role('heading',name='Unresolved payment notices / plans',exact=True))
            planned=planner.locator('.card').filter(has=page.get_by_role('heading',name='Add planned payment',exact=True))
            page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
            overview.get_by_text('No records yet. Open Workspace to import canonical JSON.',exact=True).wait_for()
            nav.get_by_role('button',name='Workspace',exact=True).click();workspace.locator('#file').set_input_files(fixture)
            expect(preview.locator('p:not(.warn)')).to_have_text('9 new records · 0 duplicates · 0 conflicts · 3 cards');workspace.get_by_role('button',name='Merge import',exact=True).click();expect(notice).to_have_text('Imported 9 new records; 0 duplicates skipped.')
            nav.get_by_role('button',name='Overview',exact=True).click();expect(replacement.locator('.amount')).to_be_visible();expect(replacement.locator('.amount')).to_have_text('$998.05');expect(transfer.get_by_text('Matched pairs',exact=True)).to_be_visible();expect(transfer.locator('.row').filter(has=page.get_by_text('Matched pairs',exact=True)).locator('strong')).to_have_text('1');expect(replacement.locator('summary')).to_be_visible();expect(replacement.locator('summary')).to_have_text('1 reconciliation warning(s)')
            assert page.locator('#overview .amount').count()==3
            nav.get_by_role('button',name='Workspace',exact=True).click();workspace.locator('#file').set_input_files(fixture);expect(preview.locator('p:not(.warn)')).to_have_text('0 new records · 9 duplicates · 0 conflicts · 3 cards');workspace.get_by_role('button',name='Merge import',exact=True).click();expect(notice).to_have_text('Imported 0 new records; 9 duplicates skipped.')
            workspace.locator('#file').set_input_files(bad);preview.get_by_text('Import rejected:',exact=False).wait_for();assert workspace.locator('#commit').is_disabled()
            # Check browser download and actual exported payload on a single click.
            with page.expect_download() as d:workspace.get_by_role('button',name='Export JSON',exact=True).click()
            exported=json.loads(pathlib.Path(d.value.path()).read_text());assert len(exported['records'])==9
            nav.get_by_role('button',name='Planner',exact=True).click();pending.get_by_role('button',name='Confirm match',exact=True).click();expect(notice).to_have_text('Resolution saved.')
            nav.get_by_role('button',name='Records',exact=True).click();assert page.locator('#records tbody tr').count()==9
            records.get_by_label('Filter card',exact=True).select_option('new-A');assert page.locator('#records tbody tr').count()==6
            nav.get_by_role('button',name='Planner',exact=True).click();planned.get_by_label('Scheduled execution ISO timestamp with offset',exact=True).fill('2027-06-01T15:00:00-04:00');planned.get_by_role('button',name='Save plan',exact=True).click();expect(notice).to_have_text('Plan stored locally; no payment sent.')
            page.reload(wait_until='networkidle');expect(replacement.locator('.amount')).to_be_visible();expect(replacement.locator('.amount')).to_have_text('$998.05');nav.get_by_role('button',name='Records',exact=True).click();assert page.locator('#records tbody tr').count()==10
            # Capture all four populated views at both target widths.
            for size,viewport in [('desktop',{'width':1280,'height':900}),('mobile',{'width':390,'height':844})]:
                page.set_viewport_size(viewport)
                for name in ['Overview','Planner','Records','Workspace']:
                    nav.get_by_role('button',name=name,exact=True).click()
                    expect(page.locator('#'+name.lower())).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(size,name)
                    page.screenshot(path=str(visual/f'{size}-{name.lower()}.png'),full_page=True)
            assert not errors,errors;assert not external,external
            # Fail a genuine additive write, not an already-idempotent merge.
            quota_fixture=json.loads(fixture.read_text())
            extra=dict(quota_fixture['records'][-1])
            assert extra['card_id']=='card-B' and extra['type']=='reload'
            extra.update(occurred_at='2026-05-03T19:00:00.000Z',reported_balance_cents=100000)
            extra.pop('fingerprint')
            quota_fixture['records'].append(extra)
            quota_path=tmp/'quota.json';quota_path.write_text(json.dumps(quota_fixture))
            nav.get_by_role('button',name='Workspace',exact=True).click()
            workspace.locator('#file').set_input_files(quota_path)
            expect(preview.locator('p:not(.warn)')).to_have_text('1 new records · 9 duplicates · 0 conflicts · 3 cards')
            before=page.evaluate("localStorage.getItem('paypower.jsonfirst.v1')")
            assert len(json.loads(before)['records'])==10
            # Evaluate a wrapper returning a primitive; do not return the throwing function.
            assert page.evaluate("""() => {
                const original = Storage.prototype.setItem;
                window.__ppQuotaProbe = {original, attempts: 0, recordCount: null};
                Storage.prototype.setItem = function(key, value) {
                    if (this === localStorage && key === 'paypower.jsonfirst.v1') {
                        window.__ppQuotaProbe.attempts++;
                        window.__ppQuotaProbe.recordCount = JSON.parse(value).records.length;
                        throw new DOMException('Quota','QuotaExceededError');
                    }
                    return original.call(this, key, value);
                };
                return true;
            }""")
            try:
                workspace.get_by_role('button',name='Merge import',exact=True).click()
                expect(notice).to_have_text('Import not saved: Quota')
                assert page.evaluate("() => window.__ppQuotaProbe.attempts")==1
                assert page.evaluate("() => window.__ppQuotaProbe.recordCount")==11
                assert page.evaluate("localStorage.getItem('paypower.jsonfirst.v1')")==before
            finally:
                page.evaluate("""() => {
                    Storage.prototype.setItem = window.__ppQuotaProbe.original;
                    delete window.__ppQuotaProbe;
                }""")
            # Confirm the in-memory export also retains the pre-failure state.
            with page.expect_download() as d:workspace.get_by_role('button',name='Export JSON',exact=True).click()
            after=json.loads(pathlib.Path(d.value.path()).read_text())
            after.pop('exported_at',None)
            assert after==json.loads(before)
            page.reload(wait_until='networkidle')
            expect(replacement.locator('.amount')).to_have_text('$998.05')
            nav.get_by_role('button',name='Records',exact=True).click()
            expect(records.locator('tbody tr')).to_have_count(10)
            assert not errors,errors;assert not external,external
            print('PASS: Chromium desktop/mobile, preview/merge, idempotence, malformed rejection, export bytes, manual reconciliation, plan persistence, card filter, responsive overflow, quota rollback, zero external requests/page errors')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
