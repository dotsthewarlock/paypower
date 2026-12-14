"""Hosted synthetic visible DOM only. No live Gmail or native manager access."""
import datetime as dt, json, os, pathlib, subprocess, tempfile, time, zipfile
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
STAMP=(NOW-dt.timedelta(hours=1)).isoformat(timespec='milliseconds').replace('+00:00','Z')
SUBJECT='Cardholder Alert / Alerte pour le titulaire de la carte'
BODY="Hello / Bonjour Demo\nThe following credit transaction on your PayPower Prepaid Mastercard ® ending in *0123 is CAD 500.00.\nTransaction Amount / Montant de l’opération CAD 500.00\nTransaction Description / Description de l’opération Retail Agent Load\nTransaction Date and Time / Date et heure de l’opération 12-10-2026 12:00 PM (GMT)\nCurrent Balance / Solde actuel CAD 500.00\nMerchant / Commerçant Synthetic merchant"
BUNDLE=(ROOT/'extractor-v1/paypower-evidence.user.js').read_text()
VIS=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);VIS.mkdir(parents=True,exist_ok=True)
def fixture(mode):
    payload=json.dumps(dict(mode=mode,subject=SUBJECT,stamp=STAMP,body=BODY),ensure_ascii=False).replace('</','<\\/')
    return """<!doctype html><meta charset=utf-8><title>Synthetic Gmail</title><style>body{font:16px Arial;margin:24px;background:#f5f7fb}main{padding:24px;background:white}td{padding:12px}button{padding:8px}</style><button id=acct aria-label="Google Account: Demo (owner@example.test)">Account</button><main role=main></main><script>const d="""+payload+""";
const main=document.querySelector('main'),node=(tag,attrs={},text='')=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);e.textContent=text;return e};
let query='',count=0;
function render(){
 if(location.hash.startsWith('#search/')){query=location.hash;main.replaceChildren();
 if(d.mode==='stall')return;
 const range=node('div',{class:'Dj'},'1–1 of 1'),table=node('table'),row=node('tr',{class:'zA'}),cell=node('td',{},'Synthetic issuer thread'),n=node('span',{class:'bqe'},'(3)');
 cell.append(n);row.append(cell);row.onclick=()=>{location.hash='#thread/fixture'};table.append(row);main.append(range,table);return}
 if(location.hash==='#thread/fixture'){main.replaceChildren(node('h2',{class:'hP'},d.subject));
 for(let i=1;i<=3;i++){const p=node('article',{class:'adn'});if(d.mode!=='identity'||i!==2)p.setAttribute('data-legacy-message-id',i.toString(16).padStart(16,'0'));
 p.append(node('span',{class:'gD',email:'issuer@example.test'},'Issuer'),node('time',{datetime:d.mode==='timestamp'&&i===2?'Yesterday':d.stamp},d.stamp));
 const body=node('pre',{class:'a3s'},i===3?'Your One Time Passcode: 123456':d.body);
 if(d.mode!=='inaccessible'||i!==2)p.append(body);main.append(p)}return}
 main.replaceChildren(node('p',{},'Inbox'));
}
window.addEventListener('hashchange',render);render();
</script>"""
with tempfile.TemporaryDirectory() as temp:
    t=pathlib.Path(temp)
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=pathlib.Path(os.environ['PAYPOWER_PWA_ROOT']),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.5)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            ctx=browser.new_context(viewport={'width':1280,'height':800},accept_downloads=True,service_workers='block')
            mode={'value':'normal'};errors=[];outbound=[]
            def route(r):
                url=r.request.url
                if url.startswith('http://127.0.0.1:8765/'):r.continue_();return
                if url=='https://mail.google.com/mail/u/0/':
                    r.fulfill(status=200,content_type='text/html; charset=utf-8',headers={'Content-Security-Policy':"require-trusted-types-for 'script'; trusted-types 'none'"},body=fixture(mode['value']));return
                outbound.append(url);r.abort()
            ctx.route('**/*',route)
            ctx.add_init_script("window.GM_registerMenuCommand=(name,fn)=>{window.ppMenu=fn}")
            page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
            loc=lambda id:page.locator('#pp-evidence-v1 #'+id)
            def setup(scenario):
                mode['value']=scenario;page.goto('https://mail.google.com/mail/u/0/');page.evaluate(BUNDLE)
                expect(page.locator('#pp-evidence-v1')).to_be_hidden()
                page.locator('#pp-evidence-v1-floating button').click();expect(loc('account')).to_have_value('owner@example.test')
                loc('mailbox').fill('synthetic-mailbox');loc('sender').fill('issuer@example.test')
                assert (dt.datetime.fromisoformat(loc('through').input_value())-dt.datetime.fromisoformat(loc('from').input_value())).days==45
                expect(loc('extract')).to_be_disabled();loc('pilot-window').click();expect(loc('extract')).to_be_enabled()
                assert (dt.datetime.fromisoformat(loc('through').input_value())-dt.datetime.fromisoformat(loc('from').input_value())).days==7
                expect(page.locator('#pp-evidence-v1')).to_have_attribute('data-version','1.0.1')
            setup('normal');page.screenshot(path=str(VIS/'desktop-ready.png'))
            loc('extract').click();expect(loc('status')).to_contain_text('2 observations',timeout=30000)
            expect(loc('status')).to_contain_text('0 incomplete intervals');loc('diagnostics').locator('summary').click()
            diagnostic=json.loads(loc('diagnostic-output').inner_text());assert diagnostic['budget']['passes']==1 and diagnostic['budget']['queries']==1 and diagnostic['budget']['threads']==1 and diagnostic['budget']['messages']==3
            assert diagnostic['phase']=='complete' and 'identity-observed' in diagnostic['events'] and len(diagnostic['events'])<=64
            assert not any(x in json.dumps(diagnostic) for x in ['owner@example.test','synthetic-mailbox','123456','CAD 500.00'])
            page.screenshot(path=str(VIS/'desktop-complete.png'))
            with page.expect_download() as d:loc('json').click()
            jp=t/'evidence.json';d.value.save_as(jp);packet=json.loads(jp.read_text());assert packet['format']=='paypower.evidence.v1' and len(packet['observations'])==2
            assert packet['coverage'][0]['counts']==dict(matched=3,retained=2,excluded=1,inaccessible=0,parse_failed=0)
            assert packet['observations'][0]['source_id']!=packet['observations'][1]['source_id']
            assert packet['observations'][0]['evidence_fingerprint']==packet['observations'][1]['evidence_fingerprint']
            assert '123456' not in jp.read_text()
            with page.expect_download() as d:loc('zip').click()
            zp=t/'evidence.zip';d.value.save_as(zp)
            with zipfile.ZipFile(zp) as z:assert z.namelist()==['evidence.json'] and z.read('evidence.json')==jp.read_bytes() and z.testzip() is None
            assert page.evaluate('localStorage.length===0&&sessionStorage.length===0')
            loc('extract').click();expect(loc('status')).to_contain_text('2 observations',timeout=30000);expect(loc('extract')).to_be_disabled()
            assert json.loads(loc('diagnostic-output').inner_text())['budget']['passes']==2
            page.evaluate("document.querySelector('#acct').setAttribute('aria-label','Google Account: Other (other@example.test)')")
            expect(loc('json')).to_be_disabled();expect(loc('mailbox')).to_have_value('')
            setup('normal');page.evaluate("document.body.append(Object.assign(document.createElement('div'),{id:'pp-email-bootstrap'}))")
            expect(loc('extract')).to_be_disabled();expect(loc('status')).to_contain_text('Disable legacy')
            setup('identity');loc('extract').click();expect(loc('status')).to_contain_text('Stopped (identity)',timeout=30000);expect(loc('json')).to_be_disabled()
            setup('timestamp');loc('extract').click();expect(loc('status')).to_contain_text('1 incomplete intervals',timeout=30000)
            with page.expect_download() as d:loc('json').click()
            partial=json.loads(pathlib.Path(d.value.path()).read_text());assert partial['coverage'][0]['counts']['parse_failed']==1 and not partial['coverage'][0]['search_complete']
            setup('inaccessible');loc('extract').click();expect(loc('status')).to_contain_text('1 incomplete intervals',timeout=30000)
            with page.expect_download() as d:loc('json').click()
            partial=json.loads(pathlib.Path(d.value.path()).read_text());assert partial['coverage'][0]['counts']['inaccessible']==1
            setup('stall');loc('extract').click();expect(loc('cancel')).to_be_enabled();loc('cancel').click();expect(loc('status')).to_contain_text('Stopped (cancelled)',timeout=10000);expect(loc('json')).to_be_disabled()
            setup('normal');loc('close').focus();page.keyboard.press('Enter');expect(page.locator('#pp-evidence-v1')).to_be_hidden()
            expect(page.locator('#pp-evidence-v1-floating button')).to_be_focused()
            page.keyboard.press('Enter');expect(loc('account')).to_be_focused()
            page.keyboard.press('Tab');expect(loc('mailbox')).to_be_focused()
            loc('close').click();page.evaluate('window.ppMenu()');expect(loc('account')).to_be_visible()
            page.set_viewport_size({'width':390,'height':844});page.emulate_media(color_scheme='dark');page.screenshot(path=str(VIS/'mobile-dark.png'))
            assert page.locator('#pp-evidence-v1').bounding_box()['width']<=390
            assert loc('from').evaluate("(e)=>getComputedStyle(e).colorScheme")=='dark'
            page.set_viewport_size({'width':320,'height':600});page.emulate_media(color_scheme='light');page.screenshot(path=str(VIS/'mobile-320.png'))
            assert page.locator('#pp-evidence-v1').bounding_box()['width']<=320
            loc('clear').scroll_into_view_if_needed()
            expect(loc('clear')).to_be_in_viewport()
            page.screenshot(path=str(VIS/'mobile-320-controls.png'))
            loc('clear').focus();page.keyboard.press('Enter');expect(loc('mailbox')).to_have_value('');expect(loc('extract')).to_be_disabled()
            page.evaluate("window.dispatchEvent(new Event('pagehide'))")
            expect(page.locator('#pp-evidence-v1')).to_have_count(0);expect(page.locator('#pp-evidence-v1-floating')).to_have_count(0)
            assert page.evaluate('localStorage.length===0&&sessionStorage.length===0')
            # Exact published core runtime imported through ordinary UI, no settings/catalog.
            app=ctx.new_page();app.on('pageerror',lambda e:errors.append(str(e)));app.goto('http://127.0.0.1:8765/')
            expect(app.locator('body')).to_contain_text('1.1.0')
            app.locator('#file').set_input_files(jp);expect(app.locator('#import-result')).to_contain_text('Imported 2 observations',timeout=10000);expect(app.locator('#file')).to_be_enabled()
            app.locator('#file').set_input_files(zp);expect(app.locator('#import-result')).to_contain_text('Imported 0 observations',timeout=10000)
            actual=app.evaluate("JSON.parse(localStorage.getItem('paypower.evidence-workspace.v1'))");assert len(actual['evidence']['observations'])==2
            assert not errors,errors
            assert not outbound,outbound
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
print('R7_BROWSER_PASS synthetic Gmail, identity/partial/cancel/fence, JSON/ZIP, exact published Core import, no network or persisted producer data')
