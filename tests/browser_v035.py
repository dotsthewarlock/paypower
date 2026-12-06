"""v0.3.4 affected timing, acquisition, recovery and existing operational regression. Synthetic data only."""
import datetime, json, os, pathlib, shutil, subprocess, tempfile, time, tarfile, io, zipfile
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE='cdc0caa7071326c1dda20954682eb213edff6f25'
V1='paypower.jsonfirst.v1';V2='paypower.workspace.v2';SETTINGS='paypower.settings.v1';RECOVERY='paypower.import-recovery.v1'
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
            errors=[];external=[];dialogs=[];dismiss_next=[False]
            def open_page(ctx,path,fixed=None):
                page=ctx.new_page()
                if fixed:page.clock.set_fixed_time(fixed)
                page.on('pageerror',lambda err:errors.append(str(err)))
                page.on('request',lambda req:external.append(req.url) if not req.url.startswith(url) and not req.url.startswith('blob:') else None)
                def on_dialog(dialog):
                    dialogs.append(dialog.message)
                    if dismiss_next[0]:dismiss_next[0]=False;dialog.dismiss()
                    else:dialog.accept()
                page.on('dialog',on_dialog)
                page.goto(url+path+'/',wait_until='networkidle')
                return page
            def nav(page,name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
            def notice(page,txt):expect(page.locator('#notice')).to_have_text(txt)
            def upload(page,path,expected):
                nav(page,'Workspace');expect(page.locator('#file')).to_be_enabled();page.locator('#file').set_input_files(path)
                expect(page.locator('#notice')).to_contain_text(expected);expect(page.locator('#file')).to_be_enabled()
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
            # Compare preserved source and reload history, then verify the intentional timing delta.
            fixed=datetime.datetime(2026,5,4,12,0,tzinfo=datetime.timezone.utc)
            fixture_data=json.loads(fixture.read_text())
            old=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
            new=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
            oldpage=open_page(old,'baseline',fixed);newpage=open_page(new,'candidate',fixed)
            upload(oldpage,fixture,'Imported 9 new records; 0 duplicates skipped.')
            before_dialogs=len(dialogs);upload(newpage,fixture,'Imported 9 new records; 0 duplicates skipped.')
            assert len(dialogs)==before_dialogs
            assert snap(oldpage,V2)==snap(newpage,V2)
            calc="""async input=>{const {normalize}=await import('./js/model.js');const {balances}=await import('./js/engine.js');const {reloadEvents,reloadRoom}=await import('./js/decisions.js');const {defaults}=await import('./js/settings.js');const d=await normalize(input.data),s=defaults();return {balances:balances(d),loads:['Demo-A','Demo-B'].map(a=>{const e=reloadEvents(d,a);return {events:e,room:reloadRoom(e,input.now,100000,s)}})}}"""
            arg={'data':fixture_data,'now':int(fixed.timestamp()*1000)}
            assert oldpage.evaluate(calc,arg)==newpage.evaluate(calc,arg),'Unchanged balance/reload policy mismatch'
            for q in (oldpage,newpage):
                nav(q,'Bill Pay');q.evaluate("()=>{document.querySelector('#notice').textContent='';document.querySelector('#notice').hidden=true;window.scrollTo(0,0)}")
            before=oldpage.locator('#overview [data-profile="Demo-A"] .decision-time').inner_text()
            first=newpage.locator('#overview [data-profile="Demo-A"] .decision-time')
            assert first.inner_text()!='Now'
            expect(newpage.locator('#overview [data-profile="Demo-A"]')).to_contain_text('Schedule: May 5 · 00:00 ET')
            oldpage.screenshot(path=str(visual/'baseline-mobile-bill.png'),full_page=True)
            newpage.screenshot(path=str(visual/'candidate-mobile-bill.png'),full_page=True)
            bounds=[e.bounding_box() for e in newpage.locator('#overview .primary-decision').all()]
            assert len(bounds)==2 and bounds[0]['y']+bounds[0]['height']<=newpage.locator('nav').bounding_box()['y']
            profile=newpage.locator('#overview [data-profile="Demo-A"]')
            expect(profile.get_by_text('Next scheduled payment',exact=True)).to_be_visible()
            expand(newpage,'projected-Demo-A');expect(profile.locator('.meter-suggested').first).to_be_visible()
            newpage.screenshot(path=str(visual/'projected-progress.png'),full_page=True)
            profile.get_by_role('button',name='Schedule recommended payment').click()
            expect(newpage.get_by_label('Card',exact=True)).to_have_value('new-A')
            expect(newpage.get_by_label('Scheduled date (00:00 ET)',exact=True)).to_have_value('2026-05-05')
            newpage.get_by_label('Scheduled date (00:00 ET)',exact=True).fill('2026-05-06')
            newpage.get_by_label('Principal CAD',exact=True).fill('700')
            expect(newpage.get_by_label('Scheduled date (00:00 ET)',exact=True)).to_have_value('2026-05-06')
            newpage.get_by_role('button',name='Use recommended date').click()
            expect(newpage.get_by_label('Scheduled date (00:00 ET)',exact=True)).to_have_value('2026-05-05')
            newpage.screenshot(path=str(visual/'recommended-plan-form.png'),full_page=True)
            nav(newpage,'Bill Pay')
            expand(newpage,'bill-Demo-A')
            ctl=newpage.get_by_role('button',name='All',exact=True);ctl.focus();ctl.press('Enter')
            expect(newpage.get_by_role('button',name='All',exact=True)).to_have_attribute('aria-pressed','true')
            assert newpage.evaluate("document.activeElement.textContent")=='All'
            newpage.clock.set_fixed_time(datetime.datetime(2026,5,4,15,59,59,tzinfo=datetime.timezone.utc))
            newpage.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            assert not first.inner_text().startswith('Now')
            newpage.clock.set_fixed_time(datetime.datetime(2026,5,4,16,0,0,tzinfo=datetime.timezone.utc))
            newpage.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            expect(first).to_have_text('Now · 12:00')
            assert newpage.evaluate("document.activeElement.textContent")=='All'
            assert newpage.locator('details[data-disclosure="bill-Demo-A"]').evaluate('(el)=>el.open')
            nav(newpage,'Schedule');expand(newpage,'scenario');newpage.get_by_label('Scenario principal CAD',exact=True).fill('700')
            newpage.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            expect(newpage.get_by_label('Scenario principal CAD',exact=True)).to_have_value('700')
            newpage.get_by_label('Payment timing',exact=True).select_option('midnight')
            newpage.get_by_role('button',name='Apply scenario',exact=True).click()
            notice(newpage,'Illustrative scenario updated; no ledger changes.')
            expect(newpage.locator('#planner')).to_contain_text('Midnight triggers assumed')
            for event in newpage.locator('.event-summary').all():
                if 'Hypothetical payment' in event.inner_text():assert event.inner_text().startswith('00:00'),event.inner_text()
            nav(newpage,'Workspace');expect(newpage.get_by_role('button',name='Undo last import')).to_be_enabled()
            assert newpage.get_by_role('button',name='Merge import').count()==0
            # Duplicate does not consume the one undo; persists across reload.
            marker=snap(newpage,RECOVERY);upload(newpage,fixture,'Imported 0 new records; 9 duplicates skipped.')
            assert snap(newpage,RECOVERY)==marker
            newpage.reload(wait_until='networkidle');nav(newpage,'Workspace')
            expect(newpage.get_by_role('button',name='Undo last import')).to_be_enabled()
            newpage.get_by_role('button',name='Undo last import').click();notice(newpage,'Last import reversed.')
            assert snap(newpage,V2) is None and snap(newpage,RECOVERY) is None
            expect(newpage.get_by_role('button',name='Undo last import')).to_be_disabled()
            old.close();new.close()
            print('PASS: exact recorded-minute eligibility, midnight scenario, fixed-time refresh/focus, preserved source and reload history, durable one-level undo')
            ctx=browser.new_context(viewport={'width':1280,'height':900},accept_downloads=True)
            page=open_page(ctx,'candidate')
            expect(page.locator('#overview').get_by_text('Import canonical JSON or create a local profile in Workspace.')).to_be_visible()
            upload(page,fixture,'Imported 9 new records; 0 duplicates skipped.');notice(page,'Imported 9 new records; 0 duplicates skipped.')
            nav(page,'Bill Pay')
            profile=page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo-A',exact=True))
            expect(profile.locator('.amount')).to_have_text('$998.05')
            expect(profile.get_by_text('Next modeled $1,000 payment · manual',exact=True)).to_be_visible()
            expand(page,'bill-Demo-A');expect(profile.get_by_text('Additional funds',exact=True)).to_be_visible()
            expect(profile.get_by_text('Planned $500 loads',exact=True)).to_be_visible()
            page.locator('details[data-disclosure="bill-Demo-A"] > summary').click()
            page.get_by_role('button',name='All',exact=True).click();expect(page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo-A',exact=True)).locator('.compact-meters .meter-graphic')).to_have_count(3)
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
            print('PASS: preferences and manual Cobalt reconciliation')
            z=tmp/'incremental.zip'
            with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED) as archive:archive.write(fixture,'records.json')
            before_dialogs=len(dialogs);upload(page,z,'Imported 0 new records; 9 duplicates skipped.');assert len(dialogs)==before_dialogs
            before=snap(page,V2);marker=snap(page,RECOVERY)
            upload(page,bad,'Import not saved:');assert snap(page,V2)==before and snap(page,RECOVERY)==marker
            # Unified Cobalt snapshot: replace, duplicate, older/conflict rejection and undo.
            old_settings=snap(page,SETTINGS)
            current=page.evaluate("()=>({month:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7),as_of:new Date().toISOString()})")
            cobalt={'format':'paypower.cobalt.v1','currency':'CAD','month':current['month'],'as_of':current['as_of'],'posted_cents':125000,'pending_cents':37500}
            cp=tmp/'cobalt.json';cp.write_text(json.dumps(cobalt))
            before_dialogs=len(dialogs);upload(page,cp,'Cobalt snapshot reconciled; ledger unchanged.');assert len(dialogs)==before_dialogs
            saved=json.loads(snap(page,SETTINGS));assert saved['cobalt']['posted']==125000 and saved['cobalt']['pending']==37500 and saved['mode']=='used'
            assert snap(page,V2)==before
            marker=snap(page,RECOVERY);upload(page,cp,'Cobalt snapshot reconciled; ledger unchanged.');assert snap(page,RECOVERY)==marker
            conflict=tmp/'cobalt-conflict.json';conflict.write_text(json.dumps({**cobalt,'posted_cents':1}))
            upload(page,conflict,'Import not saved: Older or conflicting Cobalt snapshot');assert snap(page,RECOVERY)==marker
            nav(page,'Reload');expect(page.get_by_text('Remaining modeled 5×',exact=True)).to_be_visible();expect(page.get_by_text('$875.00',exact=True).first).to_be_visible()
            page.reload(wait_until='networkidle');nav(page,'Workspace');expect(page.get_by_role('button',name='Undo last import')).to_be_enabled()
            page.get_by_role('button',name='Undo last import').click();notice(page,'Last import reversed.')
            assert snap(page,SETTINGS)==old_settings and snap(page,V2)==before
            expect(page.get_by_role('button',name='Undo last import')).to_be_disabled()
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
            future=(datetime.datetime.now(ZoneInfo('America/Toronto'))+datetime.timedelta(days=2)).date().isoformat()
            expand(page,'add-plan');page.get_by_label('Card',exact=True).select_option('new-A');page.get_by_label('Principal CAD',exact=True).fill('100')
            page.get_by_label('Scheduled date (00:00 ET)',exact=True).fill(future)
            page.get_by_role('button',name='Save plan',exact=True).click();notice(page,'Plan stored locally; no payment sent.')
            planned=next(x['data']['record'] for x in json.loads(snap(page,V2))['changes'] if x['kind']=='plan')
            dt=datetime.datetime.fromisoformat(planned['scheduled_at'].replace('Z','+00:00')).astimezone(ZoneInfo('America/Toronto'));assert dt.date().isoformat()==future and dt.hour==dt.minute==dt.second==0
            stored=snap(page,V2);expand(page,'add-plan');page.get_by_label('Card',exact=True).select_option('new-A');page.get_by_label('Principal CAD',exact=True).fill('100');page.get_by_label('Scheduled date (00:00 ET)',exact=True).fill(future);page.get_by_role('button',name='Save plan',exact=True).click();expect(page.locator('#notice')).to_contain_text('Plan not saved:');assert snap(page,V2)==stored
            nav(page,'Bill Pay');expect(page.locator('#overview [data-profile="Demo-A"] .reservation-text').first).to_be_visible()
            page.reload(wait_until='networkidle');expect(page.locator('#overview .profile-card').filter(has=page.get_by_role('heading',name='Demo Alpha',exact=True)).locator('.amount')).to_have_text('$998.05')
            nav(page,'Activity');expect(page.locator('#records tbody tr')).to_have_count(10)
            page.get_by_label('Filter card',exact=True).select_option('new-A');expect(page.locator('#records tbody tr')).to_have_count(7)
            page.get_by_label('Filter card',exact=True).select_option('all')
            # Exact full backup restore in a fresh profile.
            full=download(page,'Export full backup');fullpath=tmp/'full.json';fullpath.write_text(json.dumps(full))
            restored=browser.new_context(accept_downloads=True,viewport={'width':390,'height':844})
            rp=open_page(restored,'candidate');before_dialogs=len(dialogs);dismiss_next[0]=True;upload(rp,fullpath,'Workspace restore cancelled.');assert len(dialogs)==before_dialogs+1 and snap(rp,V2) is None
            upload(rp,fullpath,'Full workspace restored.');assert len(dialogs)==before_dialogs+2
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
            nav(mp,'Workspace');expand(mp,'backup');before=snap(mp,V2);dismiss_next[0]=True;mp.get_by_role('button',name='Clear current workspace',exact=True).click();assert snap(mp,V2)==before
            mp.get_by_role('button',name='Clear current workspace',exact=True).click();notice(mp,'Current workspace cleared. Planning settings and protected RC2 retained.')
            assert snap(mp,V1)==legacy_text and len(json.loads(snap(mp,V2))['source']['records'])==0 and snap(mp,RECOVERY) is None
            mp.reload(wait_until='networkidle');expect(mp.locator('#overview .profile-card')).to_have_count(0)
            migrated.close()
            # Additive quota failure preserves both memory and storage.
            extra=json.loads(fixture.read_text());record=dict(extra['records'][-1]);record.update(occurred_at='2026-05-03T19:00:00.000Z',reported_balance_cents=100000);record.pop('fingerprint');extra['records'].append(record)
            ep=tmp/'extra.json';ep.write_text(json.dumps(extra))
            before=snap(page,V2);nav(page,'Workspace')
            page.evaluate("""() => {const original=Storage.prototype.setItem;window.__probe={original,attempts:0};Storage.prototype.setItem=function(key,value){if(key==='paypower.workspace.v2'){window.__probe.attempts++;throw new DOMException('Quota','QuotaExceededError')}return original.call(this,key,value)};return true}""")
            upload(page,ep,'Import not saved: Quota');notice(page,'Import not saved: Quota')
            assert page.evaluate('window.__probe.attempts')==1 and snap(page,V2)==before
            page.evaluate('()=>{Storage.prototype.setItem=window.__probe.original;delete window.__probe}')
            assert download(page,'Export full backup')==json.loads(before)
            # Successful write in another tab invalidates stale editing.
            other=open_page(ctx,'candidate')
            upload(page,ep,'Imported 1 new records; 9 duplicates skipped.');notice(page,'Imported 1 new records; 9 duplicates skipped.')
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
            print('PASS: v034 Bill Pay and Reload navigation, persistent labels and filter, Cobalt reconciliation, responsive decision pages')
            print('PASS: automatic ZIP/JSON, Cobalt snapshot replacement/rejection/undo, confirmation-only backup and clear, profile/correction, midnight plans, protected RC2, quota rollback, stale-tab refusal, responsive light/dark, zero observed external requests/page errors')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
