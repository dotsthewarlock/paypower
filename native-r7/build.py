"""Create a local-only package; exact R7 application copied except test UI and target."""
import argparse,hashlib,json,pathlib,re,zipfile
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE='aa28cfb97f2118ef7751fde940fc07200972c101'
def once(s,a,b):
    if s.count(a)!=1:raise ValueError('Source marker mismatch: '+a)
    return s.replace(a,b,1)
def read(p):return (ROOT/p).read_text(encoding='utf-8')
def write(p,s):p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(s.encode('utf-8'))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def build(out):
    out=pathlib.Path(out);out.mkdir(parents=True,exist_ok=False);app=out/'app'
    paths=['index.html','style.css']+[str(p.relative_to(ROOT)) for d in ('js','lib') for p in sorted((ROOT/d).glob('*.js'))]
    source={p:sha(ROOT/p) for p in paths}
    for p in paths:
        target=app/p;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((ROOT/p).read_bytes())
    protocol=once(read('js/acquisition-protocol.js'),"'http://127.0.0.1:8765/'","'http://127.0.0.1:8766/'")
    write(app/'js/acquisition-protocol.js',protocol)
    html=once(read('index.html'),'<h2>Workspace</h2>','<h2>Workspace</h2>\n'+read('native-r7/panel.html'))
    html=once(html,'<script type="module" src="js/app.js"></script>','<script src="fixture-data.js"></script>\n  <script type="module" src="js/app.js"></script>\n  <script type="module" src="probe-panel.js"></script>')
    write(app/'index.html',html);write(app/'probe-panel.js',read('native-r7/panel.js'))
    strip=lambda s:re.sub(r'^export ', '',s,flags=re.M)
    user=read('native-r7/metadata.txt').rstrip()+"\n\n(()=>{\n'use strict';\n"+strip(protocol)+"\n"+read('native-r7/probe.js')+"\n})();\n"
    urls=re.findall(r'https?://[^\s\'"]+',user)
    assert all(v in ['http://127.0.0.1:8766/','http://127.0.0.1:8767/worker','http://127.0.0.1:8767/worker*'] for v in urls),urls
    assert not re.search(r'^// @(?:connect|require|resource|include|grant\s+GM_xmlhttpRequest)\b',user,re.M)
    write(app/'r7-native.user.js',user)
    for name in ('serve.py','START-WINDOWS.cmd','README.txt'):
        write(out/name,read('native-r7/'+name))
    manifest={'candidate':BASE,'source_sha256':source,'package_sha256':{str(p.relative_to(out)):sha(p) for p in sorted(out.rglob('*')) if p.is_file()}}
    write(out/'MANIFEST.json',json.dumps(manifest,indent=2,sort_keys=True)+'\n')
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('directory');p.add_argument('archive');a=p.parse_args();root=pathlib.Path(a.directory);build(root)
    with zipfile.ZipFile(a.archive,'x',zipfile.ZIP_DEFLATED) as z:
        for file in sorted(root.rglob('*')):
            if file.is_file():z.write(file,'PayPower-R7-Native/'+str(file.relative_to(root)))
    print('PACKAGE_SHA256',sha(pathlib.Path(a.archive)))
