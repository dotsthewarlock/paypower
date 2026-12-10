"""Controlled Gmail DOM fixture; actual userscript manager and Gmail not tested."""
import datetime as dt,hashlib,json,os,pathlib,subprocess,tempfile,time,zipfile
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
subject='Cardholder Alert / Alerte pour le titulaire de la carte'
event=(NOW-dt.timedelta(minutes=20)).replace(second=0)
notice=NOW-dt.timedelta(minutes=10)
card=dict(card_id='test-A',card_last4='0123',account_id='Demo',status='active',reloadable=True,evidence_status='confirmed')
initial=dict(schema_version='1.0.0',cards=[card],records=[],coverage=[dict(source='email',complete=False,**{'from':stamp(NOW-dt.timedelta(days=3)),'through':stamp(NOW-dt.timedelta(hours=2))})])
def money(direction,amount,desc,balance):
    return dict(sender='issuer@example.test',body=f"The following {direction} transaction on your PayPower Prepaid Mastercard ® ending in *0123 is CAD {amount}.\nTransaction Amount / Montant de l’opération CAD {amount}\nTransaction Description / Description de l’opération {desc}\nTransaction Date and Time / Date et heure de l’opération {event.strftime('%m-%d-%Y %I:%M %p')} (GMT)\nCurrent Balance / Solde actuel CAD {balance}\nMerchant / Commerçant Synthetic private merchant")
messages=[money('credit','500.00','Retail Agent Load','2,000.00'),money('debit','-1,000.00','Bill Payment','998.05'),money('debit','-1.95','Bill Payment','998.05'),dict(sender='issuer@example.test',noticeStamp=stamp(notice),body='PayPower has successfully created the following bill on your card ending in *0123: $1,000.00.'),dict(sender='issuer@example.test',body='Your One Time Passcode: 987654. Test only.')]
visual=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);visual.mkdir(parents=True,exist_ok=True)
fixture=(ROOT/'tests/fixtures/gmail-r7.html').read_text().replace('const search=location.hash;','let search=location.hash;').replace('function render(){','function render(){if(location.hash.startsWith("#search/")&&!/\\/fixture-\\d+$/.test(location.hash))search=location.hash;')
bundle=(ROOT/'extractor/paypower-email.user.js').read_text()
shell=(ROOT/'tests/fixtures/gmail-email-rail.html').read_text()
with tempfile.TemporaryDirectory() as temp:
    initial_path=pathlib.Path(temp)/'initial.json';initial_path.write_text(json.dumps(initial))
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=pathlib.Path(os.environ['PAYPOWER_PWA_ROOT']),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            ctx=browser.new_context(viewport={'width':1280,'height':800},accept_downloads=True,service_workers='block')
            mode={'value':'normal'};outbound=[];errors=[]
            def route(r):
                url=r.request.url
                if url.startswith('http://127.0.0.1:8765/'):r.continue_();return
                if url.startswith('https://mail.google.com/mail/u/0/'):
                    data={'account':'wrong@example.test' if mode['value']=='wrong' else 'owner@example.test','subject':subject,'messages':json.loads(json.dumps(messages))}
                    if mode['value']=='sender':data['messages'][0]['sender']='other@example.test'
                    if mode['value']=='timestamp':data['messages'][3]['noticeStamp']='2026-12-06T00:30Z'
                    if mode['value']=='stall':data['messages'][0]['sender']='other@example.test'
                    html=fixture.replace('__PAYLOAD__',json.dumps(data,ensure_ascii=False).replace('</','<\\/')).replace('</body>',shell+'</body>')
                    if mode['value']=='stall':html=html.replace('window.addEventListener(\'hashchange\',render);render();','')
                    r.fulfill(status=200,content_type='text/html; charset=utf-8',headers={'Content-Security-Policy':"require-trusted-types-for 'script'; trusted-types 'none'"},body=html);return
                outbound.append(url);r.abort()
            ctx.route('**/*',route)
            page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
            ctx.add_init_script("""window.GM_registerMenuCommand=(name,fn)=>window.ppMenu=fn;window.GM_getValue=(k,d)=>{const v=sessionStorage.getItem('mock-gm:'+k);return v?JSON.parse(v):d};window.GM_setValue=(k,v)=>sessionStorage.setItem('mock-gm:'+k,JSON.stringify(v));Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.copied=v}}});""")
            def setup(scenario):
                mode['value']=scenario;page.goto('https://mail.google.com/mail/u/0/');page.evaluate(bundle)
                expect(page.locator('#pp-email-extractor')).to_be_hidden()
                page.locator('#pp-email-rail button').click()
                page.locator('#pp-email-extractor #account').fill('owner@example.test')
                page.locator('#pp-email-extractor #sender').fill('issuer@example.test')
                page.locator('#pp-email-extractor #catalog').set_input_files(initial_path)
                expect(page.locator('#pp-email-extractor #catalog-status')).to_contain_text('1 known cards loaded')
                expect(page.locator('#pp-email-extractor #extract')).to_be_enabled()
                expect(loc('days')).to_have_value('7')
                assert not loc('settings').evaluate('(e)=>e.open')
                expect(loc('extract')).to_have_text('Extract PayPower records')
                expect(loc('download-zip')).to_be_disabled()
            def loc(id):return page.locator('#pp-email-extractor #'+id)
            # Strict CSP is real: raw HTML sink must throw, not silently pass.
            sweep_page=ctx.new_page();sweep_page.on('pageerror',lambda e:errors.append(str(e)))
            sweep_page.goto('https://mail.google.com/mail/u/0/')
            assert sweep_page.evaluate("""()=>{try{document.createElement('div').innerHTML='<b>test</b>';return false}catch(e){return e.name==='TypeError'}}""")
            sweep_page.evaluate("()=>{const nav=document.createElement('nav');nav.setAttribute('role','navigation');document.body.append(nav)}")
            sweep_page.evaluate(bundle)
            expect(sweep_page.locator('#pp-email-bootstrap')).to_have_attribute('data-state','ready')
            sweep_page.evaluate("()=>{location.hash='#probe-navigation'}")
            expect(sweep_page.locator('#pp-email-probe-status')).to_contain_text('PP DX')
            sweep_page.screenshot(path=str(visual/'probe-grid.png'))
            # Real panel construction failure: early recovery must survive and export evidence.
            page.goto('https://mail.google.com/mail/u/0/')
            # Target the panel, not the earlier floating Shadow DOM construction.
            broken_panel=bundle.replace("host.id='pp-email-extractor';host.hidden=true;document.body.append(host);", "host.id='pp-email-extractor';host.hidden=true;document.body.append(host);throw new TypeError('synthetic panel startup failure');",1)
            assert broken_panel!=bundle
            page.evaluate(broken_panel)
            expect(page.locator('#pp-email-bootstrap')).to_have_attribute('data-state','failed')
            expect(page.locator('#pp-email-floating button')).to_be_visible()
            page.locator('#pp-email-floating button').click()
            expect(page.locator('#pp-email-recovery textarea')).to_have_value(__import__('re').compile('BOOT_ERROR'))
            page.screenshot(path=str(visual/'bootstrap-recovery.png'))
            with page.expect_download() as evidence:page.locator('#pp-email-recovery').get_by_role('button',name='JSON',exact=True).click()
            recovery_path=pathlib.Path(temp)/'bootstrap.json';evidence.value.save_as(recovery_path)
            assert any(e['code']=='BOOT_ERROR' and e['data']['reason']=='type-error' and e['data']['stage']==6 for e in json.loads(recovery_path.read_text())['events'])
            # Menu route available independently of full panel.
            page.evaluate('window.ppMenu()');expect(page.locator('#pp-email-recovery')).to_be_hidden()
            page.evaluate('window.ppMenu()');expect(page.locator('#pp-email-recovery')).to_be_visible()
            # Shadow DOM unavailable: plain native-button fallback and persistent recovery.
            page.goto('https://mail.google.com/mail/u/0/')
            page.evaluate("()=>{Element.prototype.attachShadow=function(){throw new DOMException('Synthetic unsupported','NotSupportedError')}}")
            page.evaluate(bundle)
            expect(page.locator('#pp-email-bootstrap')).to_have_attribute('data-state','failed')
            page.locator('#pp-email-floating button').click()
            expect(page.locator('#pp-email-recovery textarea')).to_have_value(__import__('re').compile('unsupported'))
            page.screenshot(path=str(visual/'light-dom-recovery.png'))
            # Startup rail appears after the old 15 s timeout, then finishes by attribute-only changes.
            mode['value']='normal';page.goto('https://mail.google.com/mail/u/0/')
            page.evaluate("""()=>{const rail=document.querySelector('#synthetic-rail');window.delayedRail=rail;rail.remove();setTimeout(()=>{rail.querySelector('.brC-aT5-aOt-awd-avS').style.display='block';rail.querySelector('.brC-aT5-aOt-awd-avS').setAttribute('aria-hidden','false');document.body.append(rail)},16000)}""")
            page.evaluate(bundle)
            expect(page.locator('#pp-email-extractor')).to_be_hidden()
            expect(page.locator('#synthetic-rail')).to_be_attached(timeout=22000)
            expect(page.locator('#pp-email-rail')).to_have_count(0)
            page.evaluate("""()=>{const loader=document.querySelector('.brC-aT5-aOt-awd-avS');loader.style.display='none';loader.setAttribute('aria-hidden','true')}""")
            expect(page.locator('#pp-email-rail button')).to_be_visible(timeout=5000)
            assert page.locator('#pp-email-rail').evaluate("(e)=>e.previousElementSibling.matches('.brC-aT5-aOt-awd-avS')")
            page.screenshot(path=str(visual/'late-ready.png'))
            # Transient fit rejection: usable rail but too short to fit after native cells.
            page.goto('https://mail.google.com/mail/u/0/')
            page.evaluate("()=>{document.querySelector('#synthetic-rail').style.height='180px'}")
            page.evaluate(bundle)
            page.wait_for_timeout(500)
            expect(page.locator('#pp-email-rail')).to_have_count(0)
            page.evaluate("()=>{document.querySelector('#synthetic-rail').style.height=''}")
            expect(page.locator('#pp-email-rail button')).to_be_visible(timeout=5000)
            # Existing launcher is removed while loading, then recovered without duplicate.
            page.evaluate("()=>{document.querySelector('.brC-aT5-aOt-awd-avS').style.display='block'}")
            expect(page.locator('#pp-email-rail')).to_have_count(0)
            page.evaluate("()=>{document.querySelector('.brC-aT5-aOt-awd-avS').style.display='none'}")
            expect(page.locator('#pp-email-rail button')).to_be_visible(timeout=5000)
            # Optional loader absent: retain separator fallback.
            page.goto('https://mail.google.com/mail/u/0/')
            page.evaluate("()=>document.querySelector('.brC-aT5-aOt-awd-avS').remove()")
            page.evaluate(bundle)
            expect(page.locator('#pp-email-rail button')).to_be_visible(timeout=5000)
            assert page.locator('#pp-email-rail').evaluate("(e)=>e.previousElementSibling.matches('.brC-aT5-aOt-axR')")
            print('PASS: late rail, attribute-only readiness, transient fit recovery, loading transition, optional loader')
            setup('normal');page.screenshot(path=str(visual/'ready.png'))
            launcher=page.locator('#pp-email-rail button')
            assert page.locator('#pp-email-rail').evaluate("(e)=>e.previousElementSibling.matches('.brC-aT5-aOt-awd-avS[role=presentation]')&&e.previousElementSibling.previousElementSibling.matches('.brC-aT5-aOt-axR[role=separator]')")
            assert page.locator('#pp-email-rail').bounding_box()['width']==56
            assert page.locator('#pp-email-rail').bounding_box()['height']==56
            assert launcher.bounding_box()['width']==40 and launcher.bounding_box()['height']==40
            assert page.locator('#pp-email-rail svg').bounding_box()['width']==20
            launcher.click();expect(page.locator('#pp-email-extractor')).to_be_hidden()
            page.screenshot(path=str(visual/'closed-light.png'))
            launcher.focus();launcher.press('Enter');expect(loc('account')).to_have_value('owner@example.test')
            expect(loc('extract')).to_be_enabled()
            loc('toggle').click();expect(launcher).to_be_focused()
            launcher.click();page.keyboard.press('Escape');expect(launcher).to_be_focused()
            launcher.click();page.get_by_role('tab',name='Calendar').click()
            expect(page.locator('#pp-email-extractor')).to_be_hidden()
            assert page.evaluate('window.nativeClicks')==1
            launcher.click();expect(loc('extract')).to_be_enabled()
            page.evaluate("()=>{const old=document.querySelector('#synthetic-rail');const fresh=old.cloneNode(true);fresh.querySelector('#pp-email-rail')?.remove();old.replaceWith(fresh)}")
            expect(page.locator('#pp-email-rail')).to_have_count(1)
            expect(launcher).to_be_visible()
            if not loc('extract').is_visible():launcher.click()
            expect(loc('extract')).to_be_enabled()
            page.evaluate(bundle);expect(page.locator('#pp-email-rail')).to_have_count(1)
            page.emulate_media(color_scheme='dark');page.evaluate("()=>{document.body.classList.add('dark');document.querySelector('#synthetic-rail').classList.add('brC-aMv-auO')}")
            page.screenshot(path=str(visual/'open-dark.png'))
            page.emulate_media(color_scheme='light');page.evaluate("()=>{document.body.classList.remove('dark');document.querySelector('#synthetic-rail').classList.remove('brC-aMv-auO')}")
            page.set_viewport_size({'width':680,'height':620})
            page.screenshot(path=str(visual/'constrained.png'))
            page.set_viewport_size({'width':1280,'height':800})
            expect(loc('extract')).to_be_enabled()
            loc('extract').click();expect(loc('status')).to_contain_text('4 records',timeout=30000);expect(loc('status')).to_contain_text('1 excluded')
            page.screenshot(path=str(visual/'success.png'))
            with page.expect_download() as info:loc('download').click()
            path=pathlib.Path(temp)/'result.json';info.value.save_as(path)
            text=path.read_text();result=json.loads(text)
            with page.expect_download() as info:loc('download-zip').click()
            financial_zip=pathlib.Path(temp)/'result.zip';info.value.save_as(financial_zip)
            with zipfile.ZipFile(financial_zip) as z:
                assert z.namelist()==['records.json'] and z.testzip() is None
                assert z.read('records.json')==path.read_bytes()
            coverage=result['coverage'][0]
            parse=lambda v:dt.datetime.fromisoformat(v.replace('Z','+00:00'))
            assert parse(coverage['through'])-parse(coverage['from'])==dt.timedelta(days=7)
            events=json.loads(page.locator('#pp-email-diagnostics').text_content())['events']
            assert any(e['code']=='ACQUIRE_PROGRESS' and e['data'].get('processed',0)>0 and e['data']['processed']==e['data'].get('threads') for e in events)
            expected=[('reload',50000,200000,stamp(event),'minute'),('bill_payment',-100000,99805,stamp(event),'minute'),('bill_fee',-195,99805,stamp(event),'minute'),('bill_created',100000,None,stamp(notice),'second')]
            for row,(kind,amount,balance,at,precision) in zip(result['records'],expected,strict=True):
                payload=json.dumps(['pp-fp-v1','0123',kind,at,precision,amount,balance,None],separators=(',',':'))
                assert row['fingerprint']==hashlib.sha256(payload.encode()).hexdigest(),row
            assert result['coverage'][0]['complete'] is False
            for forbidden in ['987654','Synthetic private merchant','owner@example.test','issuer@example.test']:assert forbidden not in text
            assert page.evaluate("()=>localStorage.length===0&&Object.keys(sessionStorage).every(k=>k==='mock-gm:pp.email.diagnostics.v1')")
            for scenario,code in [('wrong','account'),('sender','search'),('timestamp','timestamp')]:
                setup(scenario);loc('extract').click();expect(loc('status')).to_contain_text('Stopped ('+code+')',timeout=30000);expect(loc('download')).to_be_disabled();expect(loc('download-zip')).to_be_disabled()
            setup('stall');loc('extract').click();expect(loc('cancel')).to_be_enabled();launcher.click();expect(page.locator('#pp-email-extractor')).to_be_hidden();launcher.click();expect(loc('cancel')).to_be_enabled();loc('cancel').click();expect(loc('status')).to_contain_text('Cancelled',timeout=10000);expect(loc('download')).to_be_disabled();expect(loc('download-zip')).to_be_disabled()
            setup('normal')
            page.evaluate("()=>document.querySelector('[aria-label^=\"Google Account\"]').setAttribute('aria-label','Google Account: Synthetic (changed@example.test)')")
            expect(page.locator('#pp-email-extractor')).to_be_hidden()
            launcher.click();expect(loc('account')).to_have_value('');expect(loc('extract')).to_be_disabled()
            page.evaluate("()=>document.querySelector('#synthetic-rail').remove()")
            expect(page.locator('#pp-email-rail')).to_have_count(0)
            page.evaluate('window.ppMenu()');expect(page.locator('#pp-email-extractor')).to_be_hidden()
            page.evaluate('window.ppMenu()');expect(loc('account')).to_be_visible()
            page.screenshot(path=str(visual/'menu-fallback.png'))
            # Native adapter startup failure must not block floating access or diagnostics.
            page.goto('https://mail.google.com/mail/u/0/')
            page.evaluate("()=>document.querySelector('#synthetic-rail').remove()")
            broken=bundle.replace('const marker=\'pp-email-rail\',','throw Error(\'synthetic adapter failure\');const marker=\'pp-email-rail\',',1)
            page.evaluate(broken)
            floating=page.locator('#pp-email-floating button');expect(floating).to_be_visible()
            assert floating.bounding_box()['x']<30
            floating.click();expect(loc('account')).to_be_visible()
            loc('account').fill('owner@example.test');loc('sender').fill('issuer@example.test');loc('catalog').set_input_files(initial_path);expect(loc('extract')).to_be_enabled()
            page.evaluate("()=>document.querySelector('[aria-label^=\"Google Account\"]').setAttribute('aria-label','Google Account: Synthetic (changed@example.test)')")
            expect(page.locator('#pp-email-extractor')).to_be_hidden();floating.click();expect(loc('account')).to_have_value('');expect(loc('extract')).to_be_disabled()
            page.locator('#pp-email-extractor #diagnostics summary').click()
            expect(loc('diag-text')).to_have_value(__import__('re').compile('NATIVE_ERROR'))
            page.screenshot(path=str(visual/'floating-diagnostics.png'))
            loc('diag-copy').click();expect(loc('diag-result')).to_have_text('Copied.')
            copied=page.evaluate('window.copied');assert 'NATIVE_ERROR' in copied
            for forbidden in ['owner@example.test','issuer@example.test','987654','Synthetic private merchant','mail.google.com']:assert forbidden not in copied
            with page.expect_download() as d:loc('diag-json').click()
            diagpath=pathlib.Path(temp)/'diagnostics.json';d.value.save_as(diagpath);assert json.loads(diagpath.read_text())['schema']==1
            with page.expect_download() as d:loc('diag-zip').click()
            zpath=pathlib.Path(temp)/'diagnostics.zip';d.value.save_as(zpath)
            with zipfile.ZipFile(zpath) as z:assert z.namelist()==['diagnostics.json'];assert json.loads(z.read('diagnostics.json'))['schema']==1;assert z.testzip() is None
            page.reload();page.evaluate(bundle);floating.click();page.locator('#pp-email-extractor #diagnostics summary').click()
            expect(loc('diag-text')).to_have_value(__import__('re').compile('NATIVE_ERROR'))
            loc('diag-enable').click();expect(loc('diag-enable')).to_have_text('Enable')
            loc('diag-clear').click();assert json.loads(loc('diag-text').input_value())['events']==[]
            page.reload();page.evaluate(bundle);floating.click();page.locator('#pp-email-extractor #diagnostics summary').click()
            expect(loc('diag-enable')).to_have_text('Enable');assert json.loads(loc('diag-text').input_value())['events']==[]
            loc('diag-enable').click();expect(loc('diag-enable')).to_have_text('Disable')
            print('PASS: independent floating access, native failure isolation, diagnostic clipboard, JSON, ZIP, reload persistence, disable and clear')
            # Actual current RWA manual import and undo, no Gmail script on RWA.
            app=ctx.new_page();app.goto('http://127.0.0.1:8765/')
            app.get_by_role('navigation',name='Workspace sections').get_by_role('button',name='Workspace',exact=True).click()
            app.locator('#file').set_input_files(initial_path);expect(app.locator('#import-result')).to_contain_text('Imported',timeout=10000)
            expect(app.locator('#file')).to_be_enabled()
            before=app.evaluate("localStorage.getItem('paypower.workspace.v2')")
            app.locator('#file').set_input_files(path);expect(app.locator('#import-result')).to_contain_text('Imported 4 new records',timeout=10000)
            expect(app.locator('#file')).to_be_enabled()
            expect(app.locator('#undo-import')).to_be_enabled()
            app.locator('#undo-import').click();expect(app.locator('#undo-dialog')).to_be_visible()
            # Use actual confirmation control, defined by the current protected HTML.
            app.locator('#undo-confirm').click()
            expect(app.locator('#import-result')).to_contain_text('Last import reversed')
            app.wait_for_function("(before)=>localStorage.getItem('paypower.workspace.v2')===before",arg=before)
            app.locator('#file').set_input_files(financial_zip);expect(app.locator('#import-result')).to_contain_text('Imported 4 new records',timeout=10000)
            expect(app.locator('#file')).to_be_enabled()
            app.locator('#file').set_input_files(path);expect(app.locator('#import-result')).to_contain_text('0 new records',timeout=10000)
            print('PASS: exact v0.8.3 PWA JSON/ZIP handoff, undo and cross-format deduplication')
            # Wait only in hosted CI for the actual bounded sweep deadline.
            expect(sweep_page.locator('#pp-email-probe-status')).to_have_attribute('data-complete','true',timeout=70000)
            sweep=sweep_page.locator('#pp-email-diagnostics').text_content()
            events=json.loads(sweep)['events'];session=next(e['session'] for e in reversed(events) if e['code']=='SWEEP_START')
            results=[e for e in events if e['session']==session and e['code']=='PROBE_RESULT']
            assert sorted(e['data']['probe'] for e in results)==list(range(1,25)),results
            assert all(e['data']['reason']=='ok' for e in results),results
            assert sweep_page.locator('[data-probe]').count()==0
            assert any(e['session']==session and e['code']=='SWEEP_END' for e in events)
            assert 'owner@example.test' not in sweep and 'issuer@example.test' not in sweep
            sweep_page.screenshot(path=str(visual/'probe-complete.png'))
            print('PASS: enforced Trusted Types, bootstrap failure recovery, 24 probe outcomes and bounded cleanup')
            assert not errors,errors;assert not outbound,outbound
            browser.close()
    finally:server.terminate();server.wait(timeout=10)
print('PASS: synthetic Gmail extraction, exact fingerprints, privacy, failure, cancel, current RWA import/undo/dedup')
