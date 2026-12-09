// Deploy ONLY with exact pre-PWA rollback bytes at /paypower/service-worker.js.
// Natural waiting preserves old clients and ongoing imports/acquisition.
// No fetch interception, workspace storage access or sibling cache deletion.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const scope=new URL(self.registration.scope);
 if(scope.origin!==self.location.origin||scope.pathname!=='/paypower/')throw Error('Unexpected retirement scope');
 for(const key of await caches.keys())if(key.startsWith('paypower:/paypower/:release:'))await caches.delete(key);
 await self.registration.unregister();
})()));
