"""Hosted synthetic prior release with identical protocol and distinct shell."""
import json, subprocess
from playwright.sync_api import expect

def exercise(browser,state,tmp,current,manifest,url,key,output):
 seed=tmp/'seed'
 import shutil
 shutil.copytree(current,seed)
 html=seed/'index.html'
 html.write_text(html.read_text().replace('class="version">1.3.11','class="version">fixture'))
 old=tmp/'compatible'
 subprocess.run(['node','tools/build-pwa.mjs','--source',str(seed),'--out',str(old)],check=True)
 prior=json.loads((old/'manifest.json').read_text())['release']
 assert prior!=manifest['release']
 for count in [1,2]:
  state.update(root=old/'runtime',fault=None)
  context=browser.new_context(viewport={'width':390,'height':844})
  errors=[]
  context.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e))))
  context.add_init_script("""if(location.pathname==='/paypower/'){
    window.loads=Number(sessionStorage.opens||0)+1;sessionStorage.opens=String(window.loads);
    navigator.serviceWorker.addEventListener('message',e=>{
      if(window.hold && e.data?.protocol==='paypower-update-v1' && !e.data.abort){
        e.stopImmediatePropagation();
        document.documentElement.dataset.held='yes';
        window.resume=()=>{window.hold=false;navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:e.data,source:e.source,ports:e.ports}))};
      }
    });
    navigator.serviceWorker.addEventListener('message',e=>{
      if(window.mute && e.data?.protocol==='paypower-update-v1' && !e.data.abort)e.stopImmediatePropagation();
    });
  }""")
  page=context.new_page()
  page.goto(url)
  expect(page.locator('#pwa-status')).to_contain_text('page not controlled',timeout=15000)
  expect(page.locator('#pwa-release')).to_have_text(prior)
  page.evaluate("async()=>{await navigator.serviceWorker.ready;return true}")
  page.evaluate("""async key=>{const m=await import('./js/evidence-workspace.js');localStorage.setItem(key,JSON.stringify(m.freshEvidenceWorkspace()))}""",key)
  page.close()
  page=context.new_page();page.goto(url)
  tabs=[page]
  if count==2:
   other=context.new_page();other.goto(url+'?second');tabs.append(other)
  for t in tabs:
   expect(t.locator('#pwa-status')).to_contain_text('Offline ready')
   expect(t.locator('.version')).to_have_text('fixture')
  initial=page.evaluate("JSON.stringify(localStorage)")
  loads=[t.evaluate('window.loads') for t in tabs]
  state.update(root=current)
  button=page.locator('#pwa-check')
  hint=page.locator('#pwa-guidance')
  button.click()
  expect(button).to_have_text('Apply update',timeout=15000)
  page.screenshot(path=str(output/f'136-ready-{count}.png'))
  if count==2:
   other.evaluate("""()=>{const field=document.createElement('input');field.id='draft';document.querySelector('main').append(field)}""")
   other.locator('#draft').fill('synthetic draft')
   button.click()
   expect(hint).to_contain_text('Finish edits')
   expect(other.locator('#draft')).to_have_value('synthetic draft')
   other.evaluate("document.querySelector('#draft').remove();window.mute=true")
   button.click()
   expect(hint).to_contain_text('did not respond',timeout=9000)
   other.evaluate("window.mute=false;window.hold=true")
   button.click()
   expect(other.locator('html')).to_have_attribute('data-held','yes')
   extra=context.new_page();extra.goto(url+'?late')
   other.evaluate('window.resume()')
   expect(hint).to_contain_text('not applied')
   extra.close()
   print('V136_MEMBERSHIP_PASS',flush=True)
   other.evaluate("""()=>{File.prototype.text=()=>new Promise(resolve=>{window.finishRead=()=>resolve('invalid')})}""")
   other.locator('#file').set_input_files({'name':'busy.json','mimeType':'application/json','buffer':b'invalid'})
   expect(other.locator('#import-result')).to_contain_text('Validating evidence')
   button.click()
   expect(hint).to_contain_text('Finish edits')
   other.evaluate('window.finishRead()')
   expect(other.locator('#import-result')).to_contain_text('Import not saved')
   expect(button).to_be_enabled()
   print('V136_BUSY_PASS',flush=True)
   stale=context.new_page();stale.goto(url+'?stale')
   expect(stale.locator('#pwa-status')).to_contain_text('Offline ready')
   stale.evaluate("key=>window.dispatchEvent(new StorageEvent('storage',{key}))",key)
   expect(stale.locator('#notice')).to_contain_text('Workspace changed')
   button.click()
   expect(hint).to_contain_text('Finish edits')
   expect(button).to_be_enabled()
   stale.close()
   print('V136_STALE_PASS',flush=True)
   for t in tabs:
    expect(t.locator('main')).to_have_js_property('inert',False)
    assert t.evaluate('JSON.stringify(localStorage)')==initial
    expect(t.locator('.version')).to_have_text('fixture')
   print('V136_DRAFT_TIMEOUT_PASS',flush=True)
  if count==1:
   page.evaluate("""async release=>{
    const c=await caches.open('paypower:/paypower/:release:'+release);
    window.good=await c.match('./style.css');await c.put('./style.css',new Response('bad'))
   }""",manifest['release'])
   button.click()
   expect(hint).to_contain_text('not applied')
   expect(page.locator('.version')).to_have_text('fixture')
   page.evaluate("""async release=>{const c=await caches.open('paypower:/paypower/:release:'+release);await c.put('./style.css',window.good)}""",manifest['release'])
   expect(button).to_have_text('Check update')
   button.click()
   expect(button).to_have_text('Apply update',timeout=10000)
   print('V136_CACHE_GUARD_PASS',flush=True)
  button.click()
  for t,n in zip(tabs,loads):
   try:expect(t.locator('.version')).to_have_text('1.3.11',timeout=16000)
   except Exception:
    print('UPDATE FAILURE',t.locator('header').text_content(),errors,flush=True);raise
   expect(t.locator('#pwa-release')).to_have_text(manifest['release'])
   expect(t.locator('#pwa-status')).to_contain_text('Offline ready')
   assert t.evaluate('window.loads')==n+1
   assert t.evaluate('JSON.stringify(localStorage)')==initial
   assert t.evaluate("id=>caches.has('paypower:/paypower/:release:'+id)",prior)
  context.set_offline(True)
  page.reload()
  expect(page.locator('#pwa-status')).to_contain_text('Offline · saved release ready')
  assert page.evaluate('JSON.stringify(localStorage)')==initial
  assert not errors,errors
  print('V136_APPLY_PASS',count,manifest['release'],flush=True)
  context.close()
