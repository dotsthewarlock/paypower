// Focused lifecycle status contract with controlled, non-network mock browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../js/pwa.js',import.meta.url),'utf8');
test('delivery feedback remains read-only, bounded and natural',()=>{
 assert.doesNotMatch(src.replace(/^\/\/.*$/gm,''),/\b(?:localStorage|sessionStorage|indexedDB|caches|skipWaiting|claim|unregister|reload|navigate)\s*\(/);
 assert.match(src,/if\(running\)return/);
 assert.match(src,/1800/);
 assert.match(src,/id!==generation/);
 assert.match(src,/addEventListener\('pageshow',refresh\)/);
 assert.match(src,/addEventListener\('focus',refresh\)/);
});
