"""v0.3.3 exact baseline/candidate, synthetic matched UX and affected integration acceptance."""
import datetime, json, os, pathlib, shutil, subprocess, tempfile, time, tarfile, io, zipfile
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE='670c0ff892618eb859336912deade04daeef056f'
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
            def open_page(ctx,path,fixed=None):
                page=ctx.new_page()
                if fixed:page.clock.set_fixed_time(fixed)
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
            def expand(page,key):
                d=page.locator('details[data-disclosure="'+key+'"]');expect(d).to_have_count(1)
                if not d.evaluate('(el)=>el.open'):d.locator(':scope > summary').click()
                return d
            def download(page,name):
                nav(page,'Workspace');expand(page,'backup')
                with page.expect_download() as d:page.get_by_role('button',name=name,exact=True).click()
                return json.loads(pathlib.Path(d.value.path()).read_text())
            def snap(page,key):return page.evaluate('(key)=>localStorage.getItem(key)',key)
            def open_profile(page,name):
                nav(page,'Workspace');expand(page,'management')
                d=page.locator('#management details').filter(has=page.get_by_text(name,exact=True))
                if not d.evaluate('(el)=>el.open'):d.locator(':scope > summary').click()
                return d
            # Fresh exact matched measurements, both active profiles, same fixed time and state.
            fixed=datetime.datetime(2026,5,4,12,0,tzinfo=datetime.timezone.utc)
            fixture_data=json.loads(fixture.read_text())
            old=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
            new=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
            oldpage=open_page(old,'baseline',fixed);newpage=open_page(new,'candidate',fixed)
            for q in (oldpage,newpage):
                upload(q,fixture,'9 new records');notice(q,'Imported 9 new records; 0 duplicates skipped.')
                q.evaluate("()=>{document.querySelector('#notice').textContent='';document.querySelector('#notice').hidden=true}")
            calc="""async input=>{const {normalize}=await import('./js/model.js');const {decisions,cobaltBudget}=await import('./js/decisions.js');const {defaults}=await import('./js/settings.js');const d=await normalize(input.data),s=defaults();return ['new-A','card-B'].map(c=>decisions(d,c,s,{now:input.now}))}"""
            arg={'data':fixture_data,'now':int(fixed.timestamp()*1000)}
            assert oldpage.evaluate(calc,arg)==newpage.evaluate(calc,arg),'Analytical result mismatch'
            metrics={}
            for name,section,limit in [('Bill Pay','overview',.35),('Reload','reload',.35),('Schedule','planner',.50)]:
                for q in (oldpage,newpage):
                    nav(q,name);q.evaluate('window.scrollTo(0,0)')
                    expect(q.locator('#'+section)).to_be_visible()
                before=oldpage.evaluate('document.documentElement.scrollHeight')
                after=newpage.evaluate('document.documentElement.scrollHeight')
                reduction=1-after/before
                metrics[section]={'baseline_px':before,'candidate_px':after,'reduction':round(reduction,4),'target':limit}
                print('UX_METRIC',section,before,after,reduction,flush=True)
                if section!='planner':
                    cards=newpage.locator('#'+section+' .primary-decision')
                    expect(cards).to_have_count(2)
                    bottom=newpage.locator('nav').bounding_box()['y']
                    bounds=[e.bounding_box() for e in cards.all()]
                    metrics[section]['primary_bottoms']=[round(z['y']+z['height'],1) for z in bounds]
                    metrics[section]['usable_bottom']=round(bottom,1)
                oldpage.screenshot(path=str(visual/f'baseline-mobile-{section}.png'),full_page=True)
                newpage.screenshot(path=str(visual/f'candidate-mobile-{section}.png'),full_page=True)
            (visual/'matched-metrics.json').write_text(json.dumps(metrics,indent=2))
            # Validate refresh and focus, keeping the same synthetic fixture and disclosure.
            nav(newpage,'Bill Pay')
            expand(newpage,'bill-Demo-A')
            ctl=newpage.get_by_role('button',name='All',exact=True);ctl.focus();ctl.press('Enter')
            expect(newpage.get_by_role('button',name='All',exact=True)).to_have_attribute('aria-pressed','true')
            assert newpage.evaluate("document.activeElement.textContent")=='All'
            assert newpage.locator('details[data-disclosure="bill-Demo-A"]').evaluate('(el)=>el.open')
            first=newpage.locator('#overview [data-profile="Demo-A"] .decision-time')
            assert first.inner_text()!='Now'
            newpage.clock.set_fixed_time(datetime.datetime(2026,5,4,16,3,tzinfo=datetime.timezone.utc))
            newpage.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            expect(first).to_have_text('Now')
            assert newpage.evaluate("document.activeElement.textContent")=='All'
            assert newpage.locator('details[data-disclosure="bill-Demo-A"]').evaluate('(el)=>el.open')
            # Foreground refresh must not wipe an unfinished scenario or a preview.
            nav(newpage,'Schedule');expand(newpage,'scenario');newpage.get_by_label('Scenario principal CAD',exact=True).fill('700')
            newpage.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            expect(newpage.get_by_label('Scenario principal CAD',exact=True)).to_have_value('700')
            nav(newpage,'Workspace');newpage.locator('#file').set_input_files(fixture);expect(newpage.locator('#preview')).to_contain_text('9 duplicates')
            newpage.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            expect(newpage.locator('#preview')).to_contain_text('9 duplicates')
            old.close();new.close()
            # Keep measurements and assert after all affected integration checks.
            ctx=browser.new_context(viewport={'width':1280,'height':900},accept_downloads=True)
            page=open_page(ctx,'candidate')
            expect(page.locator('#overview').get_by_text('Import canonical JSON or create a local profile in Workspace.')).to_be_visible()
            upload(page,fixture,'9 new records');notice(page,'Imported 9 new records; 0 duplicates skipped.')
            nav(page,'Bill Pay')
            profile=page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo-A',exact=True))
            expect(profile.locator('.amount')).to_have_text('$998.05')
            expect(profile.get_by_text('Next modeled $1,000 payment',exact=True)).to_be_visible()
            expand(page,'bill-Demo-A');expect(profile.get_by_text('Additional funds',exact=True)).to_be_visible()
            expect(profile.get_by_text('Planned $500 loads',exact=True)).to_be_visible()
            page.locator('details[data-disclosure="bill-Demo-A"] > summary').click()
            page.get_by_role('button',name='All',exact=True).click();expect(page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo-A',exact=True)).locator('.meter-graphic')).to_have_count(3)
            page.get_by_role('button',name='Used',exact=True).click()
            expect(page.get_by_role('button',name='Used',exact=True)).to_have_attribute('aria-pressed','true')
            assert json.loads(snap(page,'paypower.settings.v1'))['mode']=='used'
            notice(page,'Planning settings saved; transaction data unchanged.')
            page.reload(wait_until='networkidle');expect(page.get_by_role('button',name='Used',exact=True)).to_have_attribute('aria-pressed','true')
            nav(page,'Reload');expect(page.get_by_role('heading',name='Shared Cobalt · 5×')).to_be_visible();expect(page.locator('#reload .profile-card')).to_have_count(2)
            nav(page,'Workspace');expand(page,'planning');page.get_by_label('Cobalt eligible posted CAD',exact=True).fill('1000');page.get_by_label('Cobalt pending eligible CAD',exact=True).fill('500');page.get_by_role('button',name='Save planning settings',exact=True).click();notice(page,'Planning settings saved; transaction data unchanged.')
            nav(page,'Reload');expect(page.get_by_text('Shared Cobalt · 5×',exact=True)).to_be_visible();expect(page.locator('#reload').get_by_text('Unknown utilization',exact=False)).to_have_count(0)
            nav(page,'Bill Pay')
            expect(page.locator('#overview .profile-card')).to_have_count(2)
            print('PASS: matched decision result equivalence and refresh/focus preservation')
            z=tmp/'incremental.zip'
            with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED) as archive:archive.write(fixture,'records.json')
            upload(page,z,'0 new records · 9 duplicates');notice(page,'Imported 0 new records; 9 duplicates skipped.')
            page.locator('#file').set_input_files(bad);expect(page.locator('#preview')).to_contain_text('Import rejected:');expect(page.locator('#commit')).to_be_disabled()
            initial=download(page,'Export full backup');assert initial['format']=='paypower.workspace.v2' and len(initial['source']['records'])==9
            canonical=download(page,'Export canonical v1');assert canonical['schema_version']=='1.0.0' and len(canonical['records'])==9
            # Reconcile, reopen and reverse user decisions.
            nav(page,'Activity');expand(page,'pending');page.get_by_role('button',name='Confirm match',exact=True).click();notice(page,'Resolution saved.')
            expand(page,'resolutions');page.get_by_role('button',name='Reopen notice',exact=True).click();notice(page,'Notice reopened.')
            expand(page,'corrections');reopen=page.locator('.notice-item').filter(has=page.get_by_text('Reopen payment notice',exact=True))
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
            nav(page,'Activity');expand(page,'corrections')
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
            nav(page,'Schedule');expand(page,'scenario')
            page.get_by_label('Scenario principal CAD',exact=True).fill('500')
            page.get_by_label('Reload method',exact=True).select_option('online_debit')
            page.get_by_label('Override card',exact=True).select_option('new-A')
            page.get_by_label('Illustrative balance CAD',exact=True).fill('2000')
            page.get_by_role('button',name='Apply scenario',exact=True).click();notice(page,'Illustrative scenario updated; no ledger changes.')
            expect(page.get_by_text('Hypothetical payment · $500.00',exact=True).first).to_be_visible()
            future=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(days=2)).replace(microsecond=0).isoformat().replace('+00:00','Z')
            expand(page,'add-plan');page.get_by_label('Card',exact=True).select_option('new-A');page.get_by_label('Principal CAD',exact=True).fill('100')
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
            # Collapse retained disclosures for default-state visual review.
            page.evaluate("()=>document.querySelectorAll('details[open]').forEach(d=>d.open=false)")
            for size,viewport in [('desktop',{'width':1280,'height':900}),('mobile',{'width':390,'height':844})]:
                page.set_viewport_size(viewport)
                for name,section in [('Bill Pay','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records'),('Workspace','workspace')]:
                    nav(page,name);expect(page.locator('#'+section)).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(size,name)
                    page.screenshot(path=str(visual/f'{size}-{section}.png'),full_page=True)
            page.emulate_media(color_scheme='dark')
            nav(page,'Bill Pay');assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(visual/'mobile-dashboard-dark.png'),full_page=True)
            # Additional narrow, tablet and text-resize boundaries.
            for width in (320,390,768,1280):
                page.set_viewport_size({'width':width,'height':844})
                for theme in ('light','dark'):
                    page.emulate_media(color_scheme=theme)
                    for name,section in [('Bill Pay','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records'),('Workspace','workspace')]:
                        nav(page,name)
                        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(width,theme,section)
                        assert page.evaluate("()=>[...document.querySelectorAll('nav button')].every(b=>b.getBoundingClientRect().height>=48)"),(width,theme)
            page.set_viewport_size({'width':390,'height':844})
            page.evaluate("document.documentElement.style.fontSize='200%'")
            for name in ('Bill Pay','Reload','Schedule','Activity','Workspace'):
                nav(page,name);assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),('200% text',name)
            page.evaluate("document.documentElement.style.fontSize=''")
            assert not errors,errors;assert not external,external
            print('PASS: responsive themes 320/390/768/1280, 200% text, touch targets, storage and ZIP regression')
            for key,m in metrics.items():
                assert m['reduction']>=m['target'],(key,m)
                if 'primary_bottoms' in m:assert max(m['primary_bottoms'])<=m['usable_bottom'],(key,m)
            print('PASS: all matched UX targets',json.dumps(metrics))

            print('PASS: v033 Bill Pay and Reload navigation, persistent labels and filter, Cobalt reconciliation, responsive decision pages')
            print('PASS: synthetic Chromium import/dedup/rejection, profile lifecycle, correction reversal, plan and scenario, complete backup/restore, untouched RC2 migration, quota rollback, stale-tab refusal, responsive light/dark, no external requests/page errors')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
