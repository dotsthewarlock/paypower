"""Exercise the packaged loopback origins and actual candidate importer in Chromium.
GM APIs are MOCKED; this is not native Tampermonkey evidence."""
import hashlib,json,os,pathlib,subprocess,sys,time,urllib.request,urllib.error
from playwright.sync_api import sync_playwright,expect
root=pathlib.Path(sys.argv[1]);out=pathlib.Path(sys.argv[2]);APP='http://127.0.0.1:8766/';WORKER='http://127.0.0.1:8767/worker'
JOB='r7-native-probe.job';KEY='r7-native-probe.key';RESULT='r7-native-probe.result.'
V2='paypower.workspace.v2'
mock=r"""
(()=>{let serial=0;const listeners=new Map();
window.GM_info={scriptHandler:'MOCK GM',version:'CI'};
window.GM_getValue=async(k,d)=>{const v=await window.__gmGet(k);return v===null?d:v};
window.GM_setValue=async(k,v)=>window.__gmSet(k,v);
window.GM_deleteValue=async(k)=>window.__gmDelete(k);
window.GM_addValueChangeListener=async(k,fn)=>{let last=JSON.stringify(await GM_getValue(k,null)),busy=false;const id=++serial;const timer=setInterval(async()=>{if(busy)return;busy=true;try{const v=await GM_getValue(k,null),next=JSON.stringify(v);if(next!==last){const old=JSON.parse(last);last=next;fn(k,old,v,true)}}finally{busy=false}},50);listeners.set(id,timer);return id};
window.GM_removeValueChangeListener=id=>{clearInterval(listeners.get(id));listeners.delete(id)};
window.GM_registerMenuCommand=(name,fn)=>{(window.__menus??={})[name]=fn;return ++serial};
window.GM_openInTab=(href,opts)=>{if(opts.active!==false||!href.startsWith('http://127.0.0.1:8767/worker?'))throw Error('Wrong target or focus request');const w=window.open(href,'_blank');const handle={get closed(){return w?.closed===true},close(){w?.close();handle.onclose?.()}};return handle};
})();
"""
def wait_url(url):
    for _ in range(80):
        try:return urllib.request.urlopen(url,timeout=1).read()
        except OSError:time.sleep(.1)
    raise RuntimeError('Server did not start')
def deny(path,headers=None,status=404):
    try:urllib.request.urlopen(urllib.request.Request(APP+path,headers=headers or {}),timeout=1)
    except urllib.error.HTTPError as e:assert e.code==status,(path,e.code);return
    raise AssertionError('Unexpected allowed path '+path)
server=subprocess.Popen([sys.executable,str(root/'serve.py'),'--no-open'],stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
try:
    wait_url(APP);deny('MANIFEST.json');deny('serve.py');deny('',{'Host':'example.test'},403);deny('r7-native.user.js?unexpected=1')
    gm={};writes=[];outside=[];opened=[]
    def setval(_source,k,v):gm[k]=v;writes.append((k,v));return True
    def delete(_source,k):gm.pop(k,None);return True
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
        ctx=browser.new_context(viewport={'width':1000,'height':900},accept_downloads=True)
        ctx.expose_binding('__gmGet',lambda _source,k:gm.get(k));ctx.expose_binding('__gmSet',setval);ctx.expose_binding('__gmDelete',delete)
        def route(route):
            url=route.request.url
            if url.startswith(APP) or url.startswith(WORKER+'?'):
                if url.startswith(WORKER+'?'):opened.append(url)
                route.continue_();return
            outside.append(url);route.abort()
        ctx.route('**/*',route)
        script=(root/'app/r7-native.user.js').read_text()
        ctx.add_init_script(script=mock+"\ndocument.addEventListener('DOMContentLoaded',()=>{\n"+script+"\n},{once:true});")
        page=ctx.new_page();errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(APP,wait_until='networkidle')
        expect(page.locator('#overview h2')).to_have_text('Bill Pay')
        page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name='Workspace',exact=True).click()
        expect(page.locator('#r7-runtime')).to_contain_text('MOCK GM')
        page.locator('#r7-seed').click();expect(page.locator('#notice')).to_contain_text('Imported 1 new records')
        seed=page.evaluate('(k)=>localStorage.getItem(k)',V2)
        page.on('dialog',lambda d:d.dismiss())
        page.evaluate("()=>window.__menus['Prepare synthetic pairing']()")
        key=gm[KEY];assert len(key)==64
        page.locator('details').filter(has_text='Companion setup · on-demand only').locator(':scope > summary').click()
        page.locator('#acq-key').fill(key);page.locator('#acq-pair').click()
        expect(page.locator('#acq-status')).to_contain_text('Session paired')
        def click_refresh():
            expect(page.locator('#acq-refresh')).to_be_enabled();page.locator('#acq-refresh').click()
        def idle(text):
            expect(page.locator('#acq-status')).to_contain_text(text,timeout=20000)
            expect(page.locator('#r7-result')).to_contain_text('cleanup cleared',timeout=10000)
            assert JOB not in gm and not any(k.startswith(RESULT) for k in gm)
        click_refresh();idle('Acquisition imported · 4 new')
        expect(page.locator('#r7-result')).to_contain_text('fingerprint parity true')
        assert len(opened)==1
        state=page.evaluate('(k)=>localStorage.getItem(k)',V2)
        assert len(json.loads(state)['source']['records'])==5
        assert all('cipher' in v and 'body' not in v for k,v in writes if k==JOB or k.startswith(RESULT))
        click_refresh();idle('Acquisition imported · 0 new · 4 duplicate')
        unchanged=page.evaluate('(k)=>localStorage.getItem(k)',V2)
        page.locator('#r7-mode').select_option('reject');click_refresh();idle('Companion stopped (template)')
        assert page.evaluate('(k)=>localStorage.getItem(k)',V2)==unchanged
        page.locator('#r7-mode').select_option('stall');click_refresh()
        expect(page.locator('#r7-result')).to_contain_text('worker opened',timeout=10000)
        page.locator('#acq-cancel').click();idle('Acquisition cancelled')
        assert page.evaluate('(k)=>localStorage.getItem(k)',V2)==unchanged
        with page.expect_download() as dl:page.locator('#r7-export').click()
        report=json.loads(pathlib.Path(dl.value.path()).read_text())
        assert report['runtime']=='MOCK GM CI',report
        assert [x['terminal'] for x in report['reports']]==['committed','committed','rejected','cancelled'],report
        assert all(x['fingerprint_parity'] for x in report['reports'])
        assert all(x['cleanup']=='cleared' for x in report['reports']),report
        assert report['reports'][2]['unchanged'] and report['reports'][3]['unchanged']
        assert key not in json.dumps(report)
        assert not outside,outside
        assert not errors,errors
        page.screenshot(path=str(out/'synthetic-preview.png'),full_page=True)
        (out/'mock-ci-report.json').write_text(json.dumps(report,indent=2)+'\n')
        print('PASS: exact app importer + loopback transport probe, seed, four records, duplicate, failure, cancel, independent fingerprints, report, cleanup, external requests rejected. GM MOCK ONLY.')
        browser.close()
finally:
    server.terminate();server.wait(timeout=5)
