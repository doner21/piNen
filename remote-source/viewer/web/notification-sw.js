// No fetch handler, caches, network requests or background resubscription.
const managedBot = /^bot-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    let p;
    try {p=event.data?.json();} catch {return;}
    if (p?.v !== 1 || !['finished','needs-you'].includes(p.kind) || !managedBot.test(p.bot) ||
        !Number.isSafeInteger(p.until) || p.until <= Date.now() || !await self.registration.pushManager.getSubscription()) return;
    await self.registration.showNotification('piNen Remote',{
      body:p.kind === 'finished' ? 'Pi finished a turn.' : 'Pi needs an answer.',
      tag:`pinen-${p.kind}`, renotify:false, data:{bot:p.bot},
    });
  })());
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const bot=event.notification.data?.bot;
  if (typeof bot !== 'string' || !managedBot.test(bot)) return;
  event.waitUntil((async()=>{
    const destination=new URL(`/#${bot}`,self.location.origin).href;
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const same=clients.find(w=>w.url === destination);
    if (same) await same.focus();
    else await self.clients.openWindow(destination);
  })());
});
self.addEventListener('message',event=>{
  if (event.data !== 'clear-pinen-notices' || !event.source?.url?.startsWith(`${self.location.origin}/`)) return;
  event.waitUntil(self.registration.getNotifications().then(rows=>{
    for (const row of rows) if (row.tag === 'pinen-finished' || row.tag === 'pinen-needs-you') row.close();
  }));
});
