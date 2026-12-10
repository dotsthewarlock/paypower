"""Hosted-only loopback lifecycle fixture; all records are invented.
No real Gmail, network provider, installation or production access."""
import datetime as dt, hashlib, http.server, json, os, pathlib, re, shutil, struct, subprocess, tempfile, threading, time, urllib.parse
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BUILD=pathlib.Path(os.environ['PAYPOWER_RUNTIME'])
A=BUILD/'runtime'
MANIFEST=json.loads((BUILD/'manifest.json').read_text())
BASE='e435e4bc8f7a70664ec800499f9f7985c14abbe9'
SOURCE='a7f4dd5067120a52670cfcb2508367ef7c69fe3c'
PREFIX='paypower:/paypower/:release:'
KEY='paypower.workspace.v2'
ORIGIN='http://127.0.0.1:8765'
URL=ORIGIN+'/paypower/'
NOW=dt.datetime(2026,12,9,15,0,tzinfo=dt.timezone.utc)
OUT=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);OUT.mkdir(parents=True,exist_ok=True)
def until(fn,label,seconds=12):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  if fn():return
  time.sleep(.1)
 raise AssertionError(label)
def check_build():
 expected=json.loads((ROOT/'tools/pwa-assets.json').read_text())
 assert set(expected)==set(MANIFEST['assets'])
 assert set(expected)=={str(x.relative_to(A)) for x in A.rglob('*') if x.is_file()}
 before=subprocess.check_output(['git','ls-tree','-r','--name-only',BASE],cwd=ROOT,text=True).splitlines()
 for path in before:
  if path not in ('index.html','style.css','js/app.js','js/acquisition-ui.js','js/views.js'):
   assert (A/path).read_bytes()==subprocess.check_output(['git','show',BASE+':'+path],cwd=ROOT),(path,'protected runtime bytes')
 for path,info in MANIFEST['assets'].items():
  body=(A/path).read_bytes()
  assert hashlib.sha256(body).hexdigest()==info['sha256']
  assert hashlib.sha1(b'blob '+str(len(body)).encode()+b'\0'+body).hexdigest()==info['gitSha']
 m=json.loads((A/'manifest.webmanifest').read_text())
 assert (m['id'],m['start_url'],m['scope'],m['display'])==('./','./','./','standalone')
 for path,n in [('icons/icon-192.png',192),('icons/icon-512.png',512),('icons/apple-touch-icon.png',180)]:
  b=(A/path).read_bytes();assert b[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',b[16:24])==(n,n)
 assert "connect-src 'none'" in (A/'index.html').read_text()
 print('PWA_G1_G2_STATIC_PASS protected bytes, manifest, PNG dimensions, exact hashes',flush=True)
check_build()
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp)
 bsrc=tmp/'Bsrc';shutil.copytree(A,bsrc)
 (bsrc/'index.html').write_text((bsrc/'index.html').read_text().replace('<title>PayPower</title>','<title>PayPower</title><meta name="fixture-release" content="B">'))
 (bsrc/'style.css').write_text((bsrc/'style.css').read_text()+'\n/* synthetic release B */\n')
 subprocess.run(['node',str(ROOT/'tools/build-pwa.mjs'),'--source',str(bsrc),'--out',str(tmp/'B')],check=True)
 B=tmp/'B'/'runtime';BID=json.loads((tmp/'B'/'manifest.json').read_text())['release']
 assert BID!=MANIFEST['release']
 prev=tmp/'previous';prev.mkdir()
 subprocess.run(['tar','-xf','-','-C',str(prev)],input=subprocess.check_output(['git','archive',BASE],cwd=ROOT),check=True)
 shutil.copyfile(BUILD/'retirement.js',prev/'service-worker.js')
 state={'root':A,'fault':None,'hits':[]}
 class Handler(http.server.BaseHTTPRequestHandler):
  def log_message(self,*args):pass
  def do_GET(self):
   path=urllib.parse.urlsplit(self.path).path
   state['hits'].append(path)
   if path=='/sibling/':
    data=b'<!doctype html><title>Sibling</title>';typ='text/html';code=200
   elif path.startswith('/paypower/'):
    rel=path[len('/paypower/'):] or 'index.html'
    if rel=='style.css' and state['fault']=='corrupt':data=b'/* corrupt release */';typ='text/css';code=200
    elif rel=='style.css' and state['fault']=='missing':data=b'not available';typ='text/plain';code=503
    elif rel in MANIFEST['assets'] or rel=='service-worker.js':
     file=state['root']/rel
     if file.is_file():
      data=file.read_bytes();code=200
      typ={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}.get(file.suffix,'application/octet-stream')
     else:data=b'not available';typ='text/plain';code=404
    else:data=b'unlisted';typ='text/plain';code=200
   else:data=b'not found';typ='text/plain';code=404
   self.send_response(code);self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.end_headers()
   try:self.wfile.write(data)
   except (BrokenPipeError,ConnectionResetError):pass
 server=http.server.ThreadingHTTPServer(('127.0.0.1',8765),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   ctx=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True,reduced_motion='reduce',service_workers='allow')
   errors=[];requests=[];dialog_mode={'accept':True}
   ctx.on('request',lambda req:requests.append(req.url))
   def new_page(url=URL):
    page=ctx.new_page();page.clock.set_fixed_time(NOW);page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept() if dialog_mode['accept'] else d.dismiss());page.goto(url,wait_until='load');return page
   def nav(page,name):
    page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def workspace(page):return page.evaluate('(k)=>localStorage.getItem(k)',KEY)
   def cache_keys(page):return page.evaluate('caches.keys()')
   def ready(page):
    expect(page.locator('#pwa-status')).to_contain_text('Offline ready',timeout=15000)
    assert page.evaluate('navigator.serviceWorker.controller !== null')
   def active_release(page):
    return page.evaluate("""async()=>{const ch=new MessageChannel();return await new Promise((ok,bad)=>{let t=setTimeout(()=>bad(Error('status timeout')),3000);ch.port1.onmessage=e=>{clearTimeout(t);ok(e.data.release)};navigator.serviceWorker.controller.postMessage('paypower-cache-status',[ch.port2])})}""")
   def update(page):
    expect(page.locator('#pwa-check')).to_be_enabled(timeout=12000)
    page.locator('#pwa-check').click()
   def wait_for_update(page):
    page.wait_for_function("async()=>Boolean((await navigator.serviceWorker.getRegistration()).waiting)",timeout=15000)
    expect(page.locator('#pwa-status')).to_contain_text('Update ready',timeout=10000)
   def marker(page):return page.locator('meta[name="fixture-release"]').count()
   sibling=new_page(ORIGIN+'/sibling/')
   assert sibling.evaluate('navigator.serviceWorker.controller===null')
   sibling.evaluate("caches.open('labs-sibling-fixture')")
   page=new_page()
   expect(page.locator('.version')).to_have_text('0.8.2')
   expect(page.locator('#pwa-status')).to_contain_text('Saved release',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller===null')
   assert page.evaluate("async()=> (await navigator.serviceWorker.getRegistration()).scope")==URL
   page.close()
   ctx.set_offline(True);page=new_page(URL+'?offline=1')
   expect(page.locator('#pwa-status')).to_contain_text('Offline · saved release ready',timeout=12000)
   assert active_release(page)==MANIFEST['release']
   expect(page.locator('.version')).to_have_text('0.8.2')
   nav(page,'Workspace')
   fixture=ROOT/'docs/examples/synthetic-records.json'
   count=len(json.loads(fixture.read_text())['records'])
   expect(page.locator('#file')).to_be_enabled()
   page.locator('#file').set_input_files(fixture);expect(page.locator('#notice')).to_contain_text('Imported',timeout=10000)
   raw=workspace(page);assert len(json.loads(raw)['source']['records'])==count
   expect(page.locator('#undo-import')).to_be_enabled()
   recovery='paypower.import-recovery.v1'
   snap=lambda p:p.evaluate("()=>Object.fromEntries(Object.entries(localStorage))")
   before=snap(page)
   page.locator('#undo-import').click()
   dialog=page.get_by_role('dialog',name='Undo last import?')
   expect(dialog).to_be_visible();expect(dialog).to_contain_text('Workspace records')
   expect(page.locator('#undo-cancel')).to_be_focused()
   page.screenshot(path=str(OUT/'v082-undo-390-light.png'),animations='disabled')
   page.keyboard.press('Tab');expect(page.locator('#undo-confirm')).to_be_focused()
   page.keyboard.press('Shift+Tab');expect(page.locator('#undo-cancel')).to_be_focused()
   page.emulate_media(color_scheme='dark');page.screenshot(path=str(OUT/'v082-undo-390-dark.png'),animations='disabled');page.emulate_media(color_scheme='light')
   page.keyboard.press('Escape');expect(dialog).not_to_be_visible();assert snap(page)==before
   expect(page.locator('#undo-import')).to_be_focused()
   page.locator('#undo-import').click();page.locator('#undo-cancel').click();assert snap(page)==before
   page.locator('#undo-import').click();page.locator('#undo-confirm').click()
   expect(page.locator('#notice')).to_contain_text('Last import reversed')
   expect(page.locator('#undo-import')).to_be_disabled()
   expect(page.locator('#import-result')).to_contain_text('Last import reversed')
   assert not workspace(page) or len(json.loads(workspace(page))['source']['records'])==0
   page.locator('#file').set_input_files(fixture);expect(page.locator('#notice')).to_contain_text('Imported')
   raw=workspace(page);assert len(json.loads(raw)['source']['records'])==count
   expect(page.locator('#import-result')).to_contain_text('Imported')
   # Duplicate ZIP is merge-only and retains the previous safe checkpoint.
   import zipfile
   archive=tmp/'records.zip'
   with zipfile.ZipFile(archive,'w',zipfile.ZIP_STORED) as z:z.writestr('records.json',fixture.read_bytes())
   before=snap(page)
   page.locator('#file').set_input_files(archive);expect(page.locator('#import-result')).to_contain_text('0 new records')
   assert snap(page)==before
   # Settings-target undo must preserve the ledger.
   cobalt={'format':'paypower.cobalt.v1','month':'2026-12','currency':'CAD','posted_cents':100000,'pending_cents':0,'as_of':'2026-12-09T14:00:00Z'}
   settings_file=tmp/'cobalt.json';settings_file.write_text(json.dumps(cobalt))
   page.locator('#file').set_input_files(settings_file);expect(page.locator('#import-result')).to_contain_text('Cobalt snapshot reconciled')
   expect(page.locator('#undo-import')).to_be_enabled();page.locator('#undo-import').click()
   expect(dialog).to_contain_text('Planning settings');assert workspace(page)==raw
   saved=snap(page);page.locator('#undo-cancel').click();assert snap(page)==saved
   page.locator('#undo-import').click();page.locator('#undo-confirm').click()
   expect(page.locator('#import-result')).to_contain_text('Last import reversed');assert workspace(page)==raw
   expect(page.locator('#undo-import')).to_be_disabled()
   # A second tab can replace the recovery checkpoint while the dialog is open.
   page.locator('#file').set_input_files(settings_file);expect(page.locator('#import-result')).to_contain_text('Cobalt snapshot reconciled')
   expect(page.locator('#undo-import')).to_be_enabled();page.locator('#undo-import').click()
   other=new_page(URL+'?undo-race=1');nav(other,'Workspace')
   cobalt.update(posted_cents=200000,as_of='2026-12-09T14:01:00Z');settings_file.write_text(json.dumps(cobalt))
   other.locator('#file').set_input_files(settings_file);expect(other.locator('#import-result')).to_contain_text('Cobalt snapshot reconciled')
   changed=snap(other);page.locator('#undo-confirm').click()
   expect(page.locator('#import-result')).to_contain_text('Recovery checkpoint changed')
   assert snap(other)==changed and workspace(page)==raw
   other.locator('#undo-import').click();other.locator('#undo-confirm').click();expect(other.locator('#import-result')).to_contain_text('Last import reversed')
   other.close();page.reload(wait_until='load');nav(page,'Workspace')
   expect(page.locator('#acq-status')).to_contain_text('Companion unavailable')
   assert page.locator('#acq-refresh').is_disabled()
   backup=page.locator('details[data-disclosure="backup"]')
   backup.locator(':scope > summary').click()
   with page.expect_download() as dl:page.locator('#export').click()
   exported=tmp/'backup.json';dl.value.save_as(exported)
   assert len(json.loads(exported.read_text())['source']['records'])==count
   backup.locator('details > summary',has_text='Compatibility exports').click()
   expect(page.locator('#export-canonical')).to_be_visible();expect(page.locator('#export-rollback')).to_be_visible()
   # The relocated destructive action must still require confirmation and retain separate settings.
   danger=page.locator('details[data-disclosure="destructive"]')
   danger.locator(':scope > summary').click()
   before=snap(page);dialog_mode['accept']=False;page.locator('#clear-workspace').click();assert snap(page)==before
   dialog_mode['accept']=True;page.locator('#clear-workspace').click()
   expect(page.locator('#notice')).to_contain_text('Current workspace cleared')
   assert len(json.loads(workspace(page))['source']['records'])==0
   assert snap(page).get('paypower.settings.v1')==before.get('paypower.settings.v1')
   expect(page.locator('#undo-import')).to_be_disabled()
   # Restoring a full backup retains confirmation and exact ledger.
   cleared=snap(page);dialog_mode['accept']=False
   page.locator('#file').set_input_files(exported);expect(page.locator('#import-result')).to_contain_text('Workspace restore cancelled')
   assert snap(page)==cleared
   dialog_mode['accept']=True;page.locator('#file').set_input_files(exported)
   expect(page.locator('#import-result')).to_contain_text('Full workspace restored')
   assert workspace(page)==raw
   # Settings reset is separate, confirmed, and leaves workspace bytes untouched.
   plan=page.locator('details[data-disclosure="planning"]');plan.locator(':scope > summary').click()
   before=snap(page);dialog_mode['accept']=False;page.get_by_role('button',name='Reset planning settings',exact=True).click();assert snap(page)==before
   dialog_mode['accept']=True;page.get_by_role('button',name='Reset planning settings',exact=True).click()
   expect(page.locator('#notice')).to_contain_text('Planning settings saved')
   assert workspace(page)==raw and snap(page).get('paypower.settings.v1') is None
   for group in page.locator('#workspace > details').all():
    if group.get_attribute('open') is not None:group.locator(':scope > summary').click()
   print('WORKSPACE_G1_G4_PASS import, ZIP, cancellation, target-specific undo, exact checkpoint race, export/restore, clear/reset isolation',flush=True)
   nav(page,'Overview');expect(page.locator('#overview .profile-card')).to_have_count(2)
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (320,390,1280):
     page.set_viewport_size({'width':width,'height':844})
     for name,section in [('Overview','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records'),('Workspace','workspace')]:
      nav(page,name);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width,name)
      assert page.locator('#'+section).is_visible()
     nav(page,'Workspace')
     if width!=320:page.screenshot(path=str(OUT/f'v082-workspace-{width}-{theme}.png'),animations='disabled',full_page=True)
     page.evaluate("document.documentElement.style.fontSize='200%'")
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width,'workspace 200%')
     page.evaluate("document.documentElement.style.fontSize=''")
     nav(page,'Overview')
     if width!=320:page.screenshot(path=str(OUT/f'v082-offline-{width}-{theme}.png'),animations='disabled',full_page=True)
   assert workspace(page)==raw
   cache_paths=page.evaluate("""async prefix=>{const c=await caches.open(prefix);return (await c.keys()).map(r=>new URL(r.url).pathname).sort()}""",PREFIX+MANIFEST['release'])
   assert cache_paths==sorted('/paypower/'+x for x in MANIFEST['assets'] if x not in ('.nojekyll','service-worker.js'))
   # Missing pinned asset must never pull another version; offline startup fails closed.
   page.evaluate("""async name=>{const c=await caches.open(name);await c.delete('/paypower/index.html')}""",PREFIX+MANIFEST['release'])
   failed=new_page(URL+'?missing=1');expect(failed.locator('body')).to_contain_text('saved release is incomplete');failed.close()
   ctx.set_offline(False)
   page.reload(wait_until='load');ready(page);assert workspace(page)==raw
   print('PWA_G3_G4_PASS offline cold launch, views, import/export/undo, reflow, same-release cache repair',flush=True)
   # Browser parses the manifest; installation UI/OS integration remains separate.
   session=ctx.new_cdp_session(page)
   appmanifest=session.send('Page.getAppManifest')
   assert appmanifest.get('data') and json.loads(appmanifest['data'])['name']=='PayPower',appmanifest
   assert not [x for x in appmanifest.get('errors',[]) if x.get('critical')],appmanifest
   session.detach()
   assert page.evaluate("""async()=>{try{await fetch('/sibling/');return false}catch{return true}}"""),'CSP connect-src'
   assert sibling.evaluate('navigator.serviceWorker.controller===null')
   assert 'labs-sibling-fixture' in cache_keys(page)
   # Corruption and missing responses must reject entire update and preserve A.
   for fault in ('corrupt','missing'):
    state.update(root=B,fault=fault)
    before=state['hits'].count('/paypower/style.css')
    update(page)
    until(lambda:state['hits'].count('/paypower/style.css')>before,'fault injection was not requested')
    page.wait_for_function("async()=>{const r=await navigator.serviceWorker.getRegistration();return !r.installing&&!r.waiting}",timeout=15000)
    assert active_release(page)==MANIFEST['release'] and PREFIX+BID not in cache_keys(page)
    assert workspace(page)==raw
   print('PWA_G5_REJECT_PASS both corrupt and incomplete updates',flush=True)
   state.update(root=B,fault=None)
   second=new_page(URL+'?second=1');ready(second)
   assert marker(second)==0
   # Representative long-lived acquisition/write locks. No update may navigate a live page.
   page.evaluate("""()=>{window.holdReady=false;void navigator.locks.request('paypower.acquisition.v1',async()=>{window.holdReady=true;await new Promise(r=>window.releaseHold=r)})}""")
   page.wait_for_function('window.holdReady===true')
   update(page);wait_for_update(page)
   assert active_release(page)==active_release(second)==MANIFEST['release']
   assert marker(page)==marker(second)==0
   assert PREFIX+BID in cache_keys(page)
   page.screenshot(path=str(OUT/'v082-update-waiting.png'),animations='disabled',full_page=True)
   page.evaluate('window.releaseHold()')
   page.close()
   assert active_release(second)==MANIFEST['release'] and marker(second)==0
   second.close()
   until(lambda:sibling.evaluate("""async()=>{const r=await navigator.serviceWorker.getRegistration('/paypower/');return r?.active?.state==='activated'&&!r.waiting&&!r.installing}"""),'B activation')
   page=new_page();ready(page);assert marker(page)==1 and active_release(page)==BID
   assert workspace(page)==raw
   assert PREFIX+MANIFEST['release'] not in cache_keys(page)
   assert 'labs-sibling-fixture' in cache_keys(page)
   # Roll back B to the exact packaged A. Both old and new clients remain consistent.
   state.update(root=A,fault=None);update(page);wait_for_update(page)
   assert marker(page)==1 and active_release(page)==BID
   page.close()
   until(lambda:sibling.evaluate("""async()=>{const r=await navigator.serviceWorker.getRegistration('/paypower/');return r?.active?.state==='activated'&&!r.waiting&&!r.installing}"""),'A rollback activation')
   ctx.set_offline(True);page=new_page();assert marker(page)==0 and active_release(page)==MANIFEST['release']
   assert workspace(page)==raw
   ctx.set_offline(False)
   print('PWA_G5_G6_PASS native waiting, multi-tab, acquisition lock, scoped cache, CSP, unchanged workspace',flush=True)
   # Pre-PWA rollback retains worker URL; retirement must wait then unregister.
   state.update(root=prev,fault=None);update(page)
   page.wait_for_function("async()=>Boolean((await navigator.serviceWorker.getRegistration()).waiting)",timeout=15000)
   assert active_release(page)==MANIFEST['release']
   page.close()
   until(lambda:sibling.evaluate("async()=>!(await navigator.serviceWorker.getRegistration('/paypower/'))"),'retirement registration removed')
   page=new_page();expect(page.locator('.version')).to_have_text('0.7.1')
   assert page.evaluate('navigator.serviceWorker.controller===null')
   assert not any(x.startswith(PREFIX) for x in cache_keys(page))
   assert 'labs-sibling-fixture' in cache_keys(page)
   assert workspace(page)==raw
   nav(page,'Overview');expect(page.locator('#overview .profile-card')).to_have_count(2)
   assert not errors,errors
   assert not [url for url in requests if not url.startswith(ORIGIN+'/') and not url.startswith('blob:')],requests
   print('PWA_G7_G8_PASS responsive status, exact earlier release rollback, retirement, data and sibling cache retained',flush=True)
   browser.close()
 finally:server.shutdown();server.server_close()
