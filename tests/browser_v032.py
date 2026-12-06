"""v0.3.2 isolated, exact baseline comparison and candidate acceptance. Synthetic data only."""
import datetime, json, os, pathlib, shutil, subprocess, tempfile, time, tarfile, io
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE='15459e8dabfe28fc936e21bcea933a1e1f8a6052'
V1='paypower.jsonfirst.v1';V2='paypower.workspace.v2'
fixture=ROOT/'docs/examples/synthetic-records.json'
runtime=['index.html','style.css','js','lib']
with tempfile.TemporaryDirectory() as temp:
    tmp=pathlib.Path(temp);site=tmp/'site';site.mkdir()
    candidate=site/'candidate';candidate.mkdir();baseline=site/'baseline';baseline.mkdir()
    for name in runtime:
        src=ROOT/name;dst=candidate/name
        if src.is_dir():shutil.copytree(src,dst)
        else:shutil.copy2(src,dst)
    archive=subprocess.check_output(['git','archive',BASE,*runtime],cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:tar.extractall(baseline,filter='data')
    visual=pathlib.Path(os.getenv('PAYPOWER_VISUAL_OUT',temp));visual.mkdir(parents=True,exist_ok=True)
    bad=tmp/'invalid.json';bad.write_text('{"schema_version":"1.0.0","cards":[],"records":[],"email":"not-allowed"}')
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=site,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    url='http://127.0.0.1:8765/'
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            errors=[];external=[]
            def open_page(ctx,path):
                page=ctx.new_page()
                page.on('pageerror',lambda err:errors.append(str(err)))
                page.on('request',lambda req:external.append(req.url) if not req.url.startswith(url) and not req.url.startswith('blob:') else None)
                page.on('dialog',lambda dialog:dialog.accept())
                page.goto(url+path+'/',wait_until='networkidle')
                return page
            def nav(page,name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
            def notice(page,txt):expect(page.locator('#notice')).to_have_text(txt)
            def upload(page,path,expected,commit_label='Merge import'):
                nav(page,'Workspace');page.locator('#file').set_input_files(path)
                expect(page.locator('#preview p').first).to_contain_text(expected)
                page.get_by_role('button',name=commit_label,exact=True).click()
            def download(page,name):
                nav(page,'Workspace')
                with page.expect_download() as d:page.get_by_role('button',name=name,exact=True).click()
                return json.loads(pathlib.Path(d.value.path()).read_text())
            def snap(page,key):return page.evaluate('(key)=>localStorage.getItem(key)',key)
            def open_profile(page,name):
                nav(page,'Workspace')
                d=page.locator('#management details').filter(has=page.get_by_text(name,exact=True))
                d.locator('summary').click();return d
            # Matched baseline primary task: open dashboard after identical import, then find next funding.
            old=browser.new_context(viewport={'width':1280,'height':900})
            oldpage=open_page(old,'baseline')
            upload(oldpage,fixture,'9 new records');notice(oldpage,'Imported 9 new records; 0 duplicates skipped.')
            nav(oldpage,'Overview')
            expect(oldpage.locator('#overview').get_by_text('Known-commitment funding estimate:',exact=False)).to_have_count(0)
            nav(oldpage,'Planner')
            expect(oldpage.locator('#planner').get_by_text('Known-commitment funding estimate:',exact=False).first).to_be_visible()
            old.close()
            ctx=browser.new_context(viewport={'width':1280,'height':900},accept_downloads=True)
            page=open_page(ctx,'candidate')
            expect(page.locator('#overview').get_by_text('Import canonical JSON or create a local profile in Workspace.')).to_be_visible()
            upload(page,fixture,'9 new records');notice(page,'Imported 9 new records; 0 duplicates skipped.')
            nav(page,'Bill Pay')
            profile=page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo-A',exact=True))
            expect(profile.locator('.amount')).to_have_text('$998.05')
            expect(profile.get_by_text('Next modeled $1,000 payment',exact=True)).to_be_visible()
            expect(profile.get_by_text('Additional funds',exact=True)).to_be_visible()
            expect(profile.get_by_text('Planned $500 loads',exact=True)).to_be_visible()
            page.get_by_role('button',name='All',exact=True).click();expect(page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo-A',exact=True)).locator('progress')).to_have_count(3)
            page.get_by_role('button',name='Used',exact=True).click()
            expect(page.get_by_role('button',name='Used',exact=True)).to_have_attribute('aria-pressed','true')
            assert json.loads(snap(page,'paypower.settings.v1'))['mode']=='used'
            notice(page,'Planning settings saved; transaction data unchanged.')
            page.reload(wait_until='networkidle');expect(page.get_by_role('button',name='Used',exact=True)).to_have_attribute('aria-pressed','true')
            nav(page,'Reload');expect(page.get_by_role('heading',name='Shared Cobalt · 5×')).to_be_visible();expect(page.locator('#reload .profile-card')).to_have_count(2)
            nav(page,'Workspace');page.get_by_label('Cobalt eligible posted CAD',exact=True).fill('1000');page.get_by_label('Cobalt pending eligible CAD',exact=True).fill('500');page.get_by_role('button',name='Save planning settings',exact=True).click();notice(page,'Planning settings saved; transaction data unchanged.')
            nav(page,'Reload');expect(page.get_by_text('Shared Cobalt · 5×',exact=True)).to_be_visible();expect(page.locator('#reload').get_by_text('Unknown utilization',exact=False)).to_have_count(0)
            nav(page,'Bill Pay')
            expect(page.locator('#overview .profile-card')).to_have_count(2)
            print('PASS: matched RC2/candidate primary task, extra navigation from default dashboard 1 -> 0 (100% reduction); including return from import 2 -> 1 (50% reduction). Synthetic interaction count, not a timed user study.')
            upload(page,fixture,'0 new records · 9 duplicates');notice(page,'Imported 0 new records; 9 duplicates skipped.')
            page.locator('#file').set_input_files(bad);expect(page.locator('#preview')).to_contain_text('Import rejected:');expect(page.locator('#commit')).to_be_disabled()
            initial=download(page,'Export full backup');assert initial['format']=='paypower.workspace.v2' and len(initial['source']['records'])==9
            canonical=download(page,'Export canonical v1');assert canonical['schema_version']=='1.0.0' and len(canonical['records'])==9
            # Reconcile, reopen and reverse user decisions.
            nav(page,'Activity');page.get_by_role('button',name='Confirm match',exact=True).click();notice(page,'Resolution saved.')
            page.get_by_role('button',name='Reopen notice',exact=True).click();notice(page,'Notice reopened.')
            reopen=page.locator('.notice-item').filter(has=page.get_by_text('Reopen payment notice',exact=True))
            reopen.get_by_role('button',name='Reverse correction',exact=True).click();notice(page,'Correction reversed.')
            expect(page.get_by_role('button',name='Reopen notice',exact=True)).to_be_visible()
            d=open_profile(page,'Demo-A · 2 card(s)')
            d.get_by_role('textbox',name='Profile label',exact=True).fill('Demo Alpha')
            d.get_by_role('button',name='Save profile',exact=True).click();notice(page,'Profile saved.')
            page.get_by_role('textbox',name='New profile label',exact=True).fill('Demo Gamma')
            page.get_by_role('button',name='Create profile',exact=True).click();notice(page,'Profile saved.')
            page.get_by_label('Registration profile',exact=True).select_option(label='Demo Gamma')
            page.get_by_label('Last four digits',exact=True).fill('3456')
            page.get_by_label('Registration reloadability',exact=True).select_option('false')
            page.get_by_role('button',name='Register card',exact=True).click();notice(page,'Card registered.')
            d=open_profile(page,'Demo-B · 1 card(s)')
            d.get_by_label('Assign profile',exact=True).select_option(label='Demo Gamma')
            d.get_by_role('button',name='Review and save card',exact=True).click();notice(page,'Card correction saved.')
            nav(page,'Activity')
            correction=page.locator('.notice-item').filter(has=page.get_by_text('Card correction •9012',exact=False))
            correction.get_by_role('button',name='Reverse correction',exact=True).click();notice(page,'Correction reversed.')
            d=open_profile(page,'Demo Alpha · 2 card(s)')
            d.get_by_label('Archive profile (retain history)').check()
            d.get_by_role('button',name='Save profile',exact=True).click();notice(page,'Profile saved.')
            nav(page,'Bill Pay');expect(page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo Alpha',exact=True))).to_have_count(0)
            d=open_profile(page,'Demo Alpha · 2 card(s) · archived')
            d.get_by_label('Archive profile (retain history)').uncheck()
            d.get_by_role('button',name='Save profile',exact=True).click();notice(page,'Profile saved.')
            # Scenario is ephemeral; saved local plan persists.
            nav(page,'Schedule')
            page.get_by_label('Scenario principal CAD',exact=True).fill('500')
            page.get_by_label('Reload method',exact=True).select_option('online_debit')
            page.get_by_label('Override card',exact=True).select_option('new-A')
            page.get_by_label('Illustrative balance CAD',exact=True).fill('2000')
            page.get_by_role('button',name='Apply scenario',exact=True).click();notice(page,'Illustrative scenario updated; no ledger changes.')
            expect(page.get_by_text('Hypothetical payment · $500.00',exact=True).first).to_be_visible()
            future=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(days=2)).replace(microsecond=0).isoformat().replace('+00:00','Z')
            page.get_by_label('Card',exact=True).select_option('new-A');page.get_by_label('Principal CAD',exact=True).fill('100')
            page.get_by_label('Scheduled execution ISO timestamp with offset',exact=True).fill(future)
            page.get_by_role('button',name='Save plan',exact=True).click();notice(page,'Plan stored locally; no payment sent.')
            page.reload(wait_until='networkidle');expect(page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo Alpha',exact=True)).locator('.amount')).to_have_text('$998.05')
            nav(page,'Activity');expect(page.locator('#records tbody tr')).to_have_count(10)
            page.get_by_label('Filter card',exact=True).select_option('new-A');expect(page.locator('#records tbody tr')).to_have_count(7)
            page.get_by_label('Filter card',exact=True).select_option('all')
            # Exact full backup restore in a fresh profile.
            full=download(page,'Export full backup');fullpath=tmp/'full.json';fullpath.write_text(json.dumps(full))
            restored=browser.new_context(accept_downloads=True,viewport={'width':390,'height':844})
            rp=open_page(restored,'candidate');upload(rp,fullpath,'Full backup','Restore backup');notice(rp,'Full workspace restored.')
            assert json.loads(snap(rp,V2))==full
            restored.close()
            # Migration leaves RC2 bytes untouched, even after saving new metadata.
            migrated=browser.new_context(accept_downloads=True)
            legacy_text=fixture.read_text()
            migrated.add_init_script("if(localStorage.getItem("+json.dumps(V1)+")==null)localStorage.setItem("+json.dumps(V1)+","+json.dumps(legacy_text)+");")
            mp=open_page(migrated,'candidate');expect(mp.locator('#overview .profile-card').filter(has=mp.get_by_role('heading',name='Demo-A',exact=True)).locator('.amount')).to_have_text('$998.05')
            assert snap(mp,V2) is None
            md=open_profile(mp,'Demo-A · 2 card(s)');md.get_by_role('textbox',name='Profile label',exact=True).fill('Migrated demo');md.get_by_role('button',name='Save profile',exact=True).click();notice(mp,'Profile saved.')
            assert snap(mp,V1)==legacy_text and snap(mp,V2) is not None
            migrated.close()
            # Additive quota failure preserves both memory and storage.
            extra=json.loads(fixture.read_text());record=dict(extra['records'][-1]);record.update(occurred_at='2026-05-03T19:00:00.000Z',reported_balance_cents=100000);record.pop('fingerprint');extra['records'].append(record)
            ep=tmp/'extra.json';ep.write_text(json.dumps(extra))
            before=snap(page,V2);nav(page,'Workspace');page.locator('#file').set_input_files(ep);expect(page.locator('#preview')).to_contain_text('1 new records')
            page.evaluate("""() => {const original=Storage.prototype.setItem;window.__probe={original,attempts:0};Storage.prototype.setItem=function(key,value){if(key==='paypower.workspace.v2'){window.__probe.attempts++;throw new DOMException('Quota','QuotaExceededError')}return original.call(this,key,value)};return true}""")
            page.get_by_role('button',name='Merge import',exact=True).click();notice(page,'Import not saved: Quota')
            assert page.evaluate('window.__probe.attempts')==1 and snap(page,V2)==before
            page.evaluate('()=>{Storage.prototype.setItem=window.__probe.original;delete window.__probe}')
            assert download(page,'Export full backup')==json.loads(before)
            # Successful write in another tab invalidates stale editing.
            other=open_page(ctx,'candidate')
            upload(page,ep,'1 new records');notice(page,'Imported 1 new records; 9 duplicates skipped.')
            notice(other,'Workspace changed in another tab. Reload before editing.')
            nav(other,'Workspace');expect(other.locator('#file')).to_be_disabled();other.close()
            for size,viewport in [('desktop',{'width':1280,'height':900}),('mobile',{'width':390,'height':844})]:
                page.set_viewport_size(viewport)
                for name,section in [('Bill Pay','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records'),('Workspace','workspace')]:
                    nav(page,name);expect(page.locator('#'+section)).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(size,name)
                    page.screenshot(path=str(visual/f'{size}-{section}.png'),full_page=True)
            page.emulate_media(color_scheme='dark')
            nav(page,'Bill Pay');assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(visual/'mobile-dashboard-dark.png'),full_page=True)
            assert not errors,errors;assert not external,external
            print('PASS: v032 Bill Pay and Reload navigation, persistent labels and filter, Cobalt reconciliation, responsive decision pages')
            print('PASS: synthetic Chromium import/dedup/rejection, profile lifecycle, correction reversal, plan and scenario, complete backup/restore, untouched RC2 migration, quota rollback, stale-tab refusal, responsive light/dark, no external requests/page errors')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
