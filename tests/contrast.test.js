import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../style.css',import.meta.url),'utf8');
function colors(text){return Object.fromEntries([...text.matchAll(/--([\w-]+):\s*#([a-f0-9]{6}|[a-f0-9]{3})(?=[;}\s])/gi)].map(x=>[x[1],x[2]]))}
function luminance(h){if(h.length===3)h=[...h].map(c=>c+c).join('');const c=h.match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]}
function ratio(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
test('semantic text, controls and meter-track contrast in both themes',()=>{
 const split=css.indexOf('@media(prefers-color-scheme:dark)'),light=colors(css.slice(0,split)),dark={...light,...colors(css.slice(split,css.indexOf('*{box-sizing',split)))};
 const textPairs=[['ink','bg'],['ink','surface'],['ink','container'],['ink','surface-low'],['muted','bg'],['muted','surface'],['muted','surface-low'],['primary','bg'],['primary','surface'],['on-primary','primary'],['on-primary-container','primary-container'],['warning-ink','warning-bg'],['warning-ink','surface'],['warning-ink','bg'],['error-ink','error-bg'],['error-ink','surface'],['error-ink','surface-low'],['success-ink','success-bg']];
 const graphicPairs=['primary','loaded','available','restricted','critical','reserved','suggested'].map(x=>[x,'track']).concat([['line','surface'],['focus','surface'],['focus','primary-container']]);
 for(const [theme,c] of [['light',light],['dark',dark]])for(const [pairs,min] of [[textPairs,4.5],[graphicPairs,3]])for(const [a,b] of pairs){const r=ratio(c[a],c[b]);assert.ok(r>=min,theme+' '+a+'/'+b+' '+r.toFixed(2)+' < '+min)}
});
